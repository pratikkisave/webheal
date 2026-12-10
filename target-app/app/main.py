"""Target web application with health checks, metrics, and chaos endpoints."""

from __future__ import annotations

import asyncio
import logging
import os
import random
import threading
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

import asyncpg
import redis.asyncio as aioredis
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, generate_latest
from pydantic import BaseModel, Field

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger("target-app")

APP_NAME = os.getenv("APP_NAME", "target-app")
APP_ROLE = os.getenv("APP_ROLE", "primary")
APP_VERSION = os.getenv("APP_VERSION", "1.0.0")
DATABASE_URL = os.getenv("DATABASE_URL", "")
REDIS_URL = os.getenv("REDIS_URL", "")

REQUEST_COUNT = Counter(
    "target_app_requests_total",
    "Total HTTP requests handled by target-app",
    ["endpoint", "status"],
)
ERROR_COUNT = Counter(
    "target_app_errors_total",
    "Total HTTP 5xx errors returned by target-app",
    ["endpoint"],
)
LEAKED_MEMORY_BYTES = Gauge(
    "target_app_leaked_memory_bytes",
    "Simulated leaked memory in bytes",
)
DB_CONNECTED_GAUGE = Gauge(
    "target_app_db_connected",
    "Whether database connectivity check succeeds (1=yes, 0=no)",
)
CPU_SPIKE_GAUGE = Gauge(
    "target_app_cpu_spike_active",
    "Whether CPU spike chaos is active (1=yes, 0=no)",
)


@dataclass
class ChaosState:
    """In-memory state tracking active fault simulations."""

    started_at: float = field(default_factory=time.time)
    crashed: bool = False
    db_disconnected: bool = False
    hang_delay_seconds: float = 0.0
    hang_until: float = 0.0
    error_rate: float = 0.0
    error_rate_affects_health: bool = False
    leaked_blocks: list[bytearray] = field(default_factory=list)
    cpu_spike_stop_event: threading.Event = field(default_factory=threading.Event)
    cpu_spike_threads: list[threading.Thread] = field(default_factory=list)
    cpu_spike_until: float = 0.0
    total_requests: int = 0
    total_errors: int = 0

    def reset(self) -> None:
        """Clear all active chaos injections and release leaked memory."""
        self.crashed = False
        self.db_disconnected = False
        self.hang_delay_seconds = 0.0
        self.hang_until = 0.0
        self.error_rate = 0.0
        self.error_rate_affects_health = False
        self.leaked_blocks.clear()
        self.cpu_spike_stop_event.set()
        for thread in self.cpu_spike_threads:
            thread.join(timeout=1.0)
        self.cpu_spike_threads.clear()
        self.cpu_spike_stop_event = threading.Event()
        self.cpu_spike_until = 0.0
        LEAKED_MEMORY_BYTES.set(0)
        CPU_SPIKE_GAUGE.set(0)
        DB_CONNECTED_GAUGE.set(1)


state = ChaosState()


class CrashRequest(BaseModel):
    """Parameters for /chaos/crash."""

    exit_process: bool = Field(
        default=True,
        description="If true, terminates the process via os._exit(1) after replying.",
    )


class MemoryLeakRequest(BaseModel):
    """Parameters for /chaos/memory-leak."""

    mb: int = Field(default=64, ge=1, le=2048)
    step_mb: int = Field(default=16, ge=1, le=256)
    interval_seconds: float = Field(default=0.1, ge=0.0, le=5.0)


class HangRequest(BaseModel):
    """Parameters for /chaos/hang."""

    delay_seconds: float = Field(default=12.0, ge=0.1, le=120.0)
    duration_seconds: float = Field(default=60.0, ge=1.0, le=600.0)


class CpuSpikeRequest(BaseModel):
    """Parameters for /chaos/cpu-spike."""

    duration_seconds: float = Field(default=15.0, ge=1.0, le=300.0)
    workers: int = Field(default=2, ge=1, le=8)


class ErrorRateRequest(BaseModel):
    """Parameters for /chaos/error-rate."""

    rate: float = Field(default=0.5, ge=0.0, le=1.0)
    affect_health: bool = Field(default=False)


async def _check_postgres() -> bool:
    """Verify PostgreSQL connectivity when configured with a postgresql DSN."""
    if state.db_disconnected:
        return False
    if not DATABASE_URL or not DATABASE_URL.startswith("postgresql"):
        return True
    dsn = DATABASE_URL.replace("postgresql+asyncpg://", "postgresql://")
    try:
        conn = await asyncio.wait_for(asyncpg.connect(dsn), timeout=1.5)
        await conn.execute("SELECT 1")
        await conn.close()
        return True
    except Exception as exc:  # noqa: BLE001
        logger.error("PostgreSQL health probe failed: %s", exc)
        return False


async def _check_redis() -> str:
    """Verify Redis connectivity when configured."""
    if not REDIS_URL:
        return "not_configured"
    client: aioredis.Redis | None = None
    try:
        client = aioredis.from_url(REDIS_URL, socket_connect_timeout=1.0, socket_timeout=1.0)
        pong = await client.ping()
        return "connected" if pong else "unavailable"
    except Exception as exc:  # noqa: BLE001
        logger.warning("Redis probe failed: %s", exc)
        return "unavailable"
    finally:
        if client is not None:
            await client.aclose()


def _cpu_burn_worker(stop_event: threading.Event, deadline: float) -> None:
    """Run CPU-intensive arithmetic until deadline or stop signal."""
    x = 1.0001
    while not stop_event.is_set() and time.time() < deadline:
        for _ in range(10000):
            x = (x * 1.00001) % 1000.0
            if x < 1.0:
                x += 1.0
    CPU_SPIKE_GAUGE.set(0)


async def _maybe_hang() -> None:
    """Inject response delay if hang chaos is active."""
    if state.hang_delay_seconds > 0 and time.time() < state.hang_until:
        logger.warning("Chaos hang active: delaying response by %.2fs", state.hang_delay_seconds)
        await asyncio.sleep(state.hang_delay_seconds)


def _record_request(endpoint: str, status_code: int) -> None:
    """Update request and error counters."""
    state.total_requests += 1
    REQUEST_COUNT.labels(endpoint=endpoint, status=str(status_code)).inc()
    if status_code >= 500:
        state.total_errors += 1
        ERROR_COUNT.labels(endpoint=endpoint).inc()


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize metrics gauges on startup and clean up chaos workers on shutdown."""
    DB_CONNECTED_GAUGE.set(1)
    LEAKED_MEMORY_BYTES.set(0)
    CPU_SPIKE_GAUGE.set(0)
    logger.info("Starting %s (%s v%s)", APP_NAME, APP_ROLE, APP_VERSION)
    yield
    state.reset()
    logger.info("Shutting down %s", APP_NAME)


app = FastAPI(
    title="Target Web Application",
    description="Sample web service monitored by the Self-Healing Platform with chaos endpoints.",
    version=APP_VERSION,
    lifespan=lifespan,
)


@app.get("/")
async def root() -> dict[str, Any]:
    """Primary application endpoint subject to hang, crash, and error-rate chaos."""
    await _maybe_hang()
    if state.crashed:
        _record_request("/", 503)
        raise HTTPException(status_code=503, detail="Application is in crashed state")
    if state.error_rate > 0 and random.random() < state.error_rate:
        _record_request("/", 500)
        logger.error("Simulated HTTP 500 error on / (error_rate=%.2f)", state.error_rate)
        raise HTTPException(status_code=500, detail="Simulated internal server error")

    _record_request("/", 200)
    return {
        "service": APP_NAME,
        "role": APP_ROLE,
        "version": APP_VERSION,
        "status": "running",
        "uptime_seconds": round(time.time() - state.started_at, 2),
    }


@app.get("/health")
async def health() -> JSONResponse:
    """Health check endpoint verified by Monitoring, Verification, and Docker."""
    await _maybe_hang()
    if state.crashed:
        _record_request("/health", 503)
        return JSONResponse(
            status_code=503,
            content={"status": "unhealthy", "reason": "application_crashed", "service": APP_NAME},
        )
    if state.error_rate_affects_health and state.error_rate > 0 and random.random() < state.error_rate:
        _record_request("/health", 500)
        return JSONResponse(
            status_code=500,
            content={"status": "unhealthy", "reason": "simulated_error_rate", "service": APP_NAME},
        )

    db_ok = await _check_postgres()
    DB_CONNECTED_GAUGE.set(1 if db_ok else 0)
    redis_status = await _check_redis()

    if not db_ok:
        _record_request("/health", 503)
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "reason": "database_disconnected",
                "service": APP_NAME,
                "role": APP_ROLE,
                "db": "disconnected",
                "redis": redis_status,
            },
        )

    _record_request("/health", 200)
    return JSONResponse(
        status_code=200,
        content={
            "status": "healthy",
            "service": APP_NAME,
            "role": APP_ROLE,
            "version": APP_VERSION,
            "db": "connected",
            "redis": redis_status,
            "uptime_seconds": round(time.time() - state.started_at, 2),
        },
    )


@app.get("/info")
async def info() -> dict[str, Any]:
    """Return service metadata and current chaos simulation status."""
    leaked_bytes = sum(len(block) for block in state.leaked_blocks)
    error_ratio = (
        round(state.total_errors / state.total_requests, 4)
        if state.total_requests > 0
        else 0.0
    )
    return {
        "service": APP_NAME,
        "role": APP_ROLE,
        "version": APP_VERSION,
        "uptime_seconds": round(time.time() - state.started_at, 2),
        "total_requests": state.total_requests,
        "total_errors": state.total_errors,
        "observed_error_rate": error_ratio,
        "chaos": {
            "crashed": state.crashed,
            "db_disconnected": state.db_disconnected,
            "hang_active": state.hang_delay_seconds > 0 and time.time() < state.hang_until,
            "hang_delay_seconds": state.hang_delay_seconds,
            "configured_error_rate": state.error_rate,
            "leaked_memory_mb": round(leaked_bytes / (1024 * 1024), 2),
            "cpu_spike_active": time.time() < state.cpu_spike_until,
        },
    }


@app.get("/metrics")
async def metrics() -> Response:
    """Expose Prometheus metrics for scraping."""
    return PlainTextResponse(generate_latest().decode("utf-8"), media_type=CONTENT_TYPE_LATEST)


@app.post("/chaos/crash")
async def chaos_crash(payload: CrashRequest | None = None) -> dict[str, Any]:
    """Simulate an application crash (or terminate process when exit_process=true)."""
    req = payload or CrashRequest()
    state.crashed = True
    logger.critical("CHAOS: /chaos/crash triggered (exit_process=%s)", req.exit_process)
    if req.exit_process:
        async def _delayed_exit() -> None:
            await asyncio.sleep(0.05)
            os._exit(1)

        asyncio.create_task(_delayed_exit())
    return {"status": "crash_triggered", "exit_process": req.exit_process}


@app.post("/chaos/memory-leak")
async def chaos_memory_leak(payload: MemoryLeakRequest | None = None) -> dict[str, Any]:
    """Progressively allocate memory blocks to simulate a memory leak."""
    req = payload or MemoryLeakRequest()
    allocated = 0
    while allocated < req.mb:
        chunk_mb = min(req.step_mb, req.mb - allocated)
        # Touch pages with non-zero bytes so OS RSS / cgroup memory reflects the allocation
        state.leaked_blocks.append(bytearray(b"\xab") * (chunk_mb * 1024 * 1024))
        allocated += chunk_mb
        total_bytes = sum(len(b) for b in state.leaked_blocks)
        LEAKED_MEMORY_BYTES.set(total_bytes)
        logger.warning(
            "CHAOS memory-leak: OutOfMemory risk — leaked %.1f MB total",
            total_bytes / (1024 * 1024),
        )
        if req.interval_seconds > 0 and allocated < req.mb:
            await asyncio.sleep(req.interval_seconds)

    total_mb = round(sum(len(b) for b in state.leaked_blocks) / (1024 * 1024), 2)
    return {"status": "memory_leaked", "added_mb": req.mb, "total_leaked_mb": total_mb}


@app.post("/chaos/hang")
async def chaos_hang(payload: HangRequest | None = None) -> dict[str, Any]:
    """Cause requests to block/hang for delay_seconds over duration_seconds."""
    req = payload or HangRequest()
    state.hang_delay_seconds = req.delay_seconds
    state.hang_until = time.time() + req.duration_seconds
    logger.warning(
        "CHAOS: /chaos/hang triggered (delay=%.1fs for %.1fs)",
        req.delay_seconds,
        req.duration_seconds,
    )
    return {
        "status": "hang_enabled",
        "delay_seconds": req.delay_seconds,
        "duration_seconds": req.duration_seconds,
    }


@app.post("/chaos/cpu-spike")
async def chaos_cpu_spike(payload: CpuSpikeRequest | None = None) -> dict[str, Any]:
    """Spawn worker threads to spike CPU utilization."""
    req = payload or CpuSpikeRequest()
    state.cpu_spike_stop_event.clear()
    deadline = time.time() + req.duration_seconds
    state.cpu_spike_until = deadline
    CPU_SPIKE_GAUGE.set(1)
    for idx in range(req.workers):
        thread = threading.Thread(
            target=_cpu_burn_worker,
            args=(state.cpu_spike_stop_event, deadline),
            name=f"chaos-cpu-{idx}",
            daemon=True,
        )
        thread.start()
        state.cpu_spike_threads.append(thread)

    logger.warning(
        "CHAOS: /chaos/cpu-spike started (%d workers for %.1fs)",
        req.workers,
        req.duration_seconds,
    )
    return {
        "status": "cpu_spike_started",
        "workers": req.workers,
        "duration_seconds": req.duration_seconds,
    }


@app.post("/chaos/db-disconnect")
async def chaos_db_disconnect() -> dict[str, str]:
    """Simulate PostgreSQL database disconnection."""
    state.db_disconnected = True
    DB_CONNECTED_GAUGE.set(0)
    logger.error("CHAOS: Database connection lost (simulated PostgreSQL disconnect)")
    return {"status": "db_disconnected"}


@app.post("/chaos/error-rate")
async def chaos_error_rate(payload: ErrorRateRequest | None = None) -> dict[str, Any]:
    """Configure probability of HTTP 500 errors on application endpoints."""
    req = payload or ErrorRateRequest()
    state.error_rate = req.rate
    state.error_rate_affects_health = req.affect_health
    logger.warning(
        "CHAOS: /chaos/error-rate set to %.2f (affect_health=%s)",
        req.rate,
        req.affect_health,
    )
    return {
        "status": "error_rate_configured",
        "rate": req.rate,
        "affect_health": req.affect_health,
    }


@app.post("/chaos/reset")
async def chaos_reset() -> dict[str, str]:
    """Reset all simulated faults and restore healthy operation."""
    state.reset()
    logger.info("CHAOS: All fault simulations reset")
    return {"status": "reset_complete"}


@app.post("/admin/reconnect-db")
async def reconnect_db() -> dict[str, Any]:
    """Recovery hook to restore database connectivity."""
    state.db_disconnected = False
    db_ok = await _check_postgres()
    DB_CONNECTED_GAUGE.set(1 if db_ok else 0)
    logger.info("Admin DB reconnect invoked: connected=%s", db_ok)
    if not db_ok:
        raise HTTPException(status_code=503, detail="Database still unreachable")
    return {"status": "db_reconnected"}
