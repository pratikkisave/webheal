"""FastAPI entrypoint for the Web Application Self-Healing Platform."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from sqlalchemy import text

from app.api.routes import router as api_router
from app.core.config import Settings, get_settings
from app.core.db import AsyncSessionLocal, Base, check_db_health, engine
from app.modules.alerts.notifier import NotificationService, ensure_alert_settings
from app.modules.alerts.ws_manager import WebSocketManager
from app.modules.auth.service import seed_default_admin
from app.modules.detection.detector import FaultDetector
from app.modules.monitoring.collector import MonitoringService
from app.modules.recovery.executor import RecoveryExecutor
from app.modules.recovery.policy import ensure_default_policies
from app.orchestrator.loop import MAPEKOrchestrator

settings = get_settings()

logging.basicConfig(
    level=settings.log_level,
    format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
)
logger = logging.getLogger("selfheal-platform")


@dataclass
class PlatformRuntime:
    """Shared service container stored on app.state.runtime."""

    settings: Settings
    monitoring: MonitoringService
    detector: FaultDetector
    executor: RecoveryExecutor
    ws_manager: WebSocketManager
    notifier: NotificationService
    orchestrator: MAPEKOrchestrator


def create_runtime() -> PlatformRuntime:
    """Construct all platform services and wire orchestrator event callbacks."""
    monitoring = MonitoringService()
    detector = FaultDetector()
    executor = RecoveryExecutor(settings=settings)
    ws_manager = WebSocketManager()
    notifier = NotificationService(settings=settings)

    async def _on_orchestrator_event(event_type: str, payload: dict[str, Any]) -> None:
        await ws_manager.broadcast(event_type, payload)
        if event_type in {"fault_detected", "incident_resolved", "incident_escalated"}:
            async with AsyncSessionLocal() as session:
                await notifier.dispatch_event(session, event_type, payload)

    orchestrator = MAPEKOrchestrator(
        session_factory=AsyncSessionLocal,
        settings=settings,
        monitoring=monitoring,
        detector=detector,
        executor=executor,
        on_event=_on_orchestrator_event,
    )
    return PlatformRuntime(
        settings=settings,
        monitoring=monitoring,
        detector=detector,
        executor=executor,
        ws_manager=ws_manager,
        notifier=notifier,
        orchestrator=orchestrator,
    )


@asynccontextmanager
async def lifespan(fastapi_app: FastAPI):
    """Initialize DB schema, seed admin/policies/alert settings, and start MAPE-K loop."""
    logger.info("Starting Self-Healing Platform backend (env=%s)", settings.environment)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Ensure incremental columns exist on pre-existing SQLite/Postgres databases
        for check_sql, alter_sql in [
            (
                "SELECT plan FROM users LIMIT 1",
                "ALTER TABLE users ADD COLUMN plan VARCHAR(32) NOT NULL DEFAULT 'free'",
            ),
            (
                "SELECT last_login_at FROM users LIMIT 1",
                "ALTER TABLE users ADD COLUMN last_login_at DATETIME",
            ),
            (
                "SELECT auth_provider FROM users LIMIT 1",
                "ALTER TABLE users ADD COLUMN auth_provider VARCHAR(32) NOT NULL DEFAULT 'local'",
            ),
            (
                "SELECT owner_user_id FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN owner_user_id INTEGER",
            ),
            (
                "SELECT public_slug FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN public_slug VARCHAR(140)",
            ),
            (
                "SELECT check_interval_seconds FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN check_interval_seconds INTEGER NOT NULL DEFAULT 10",
            ),
            (
                "SELECT maintenance_mode FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN maintenance_mode BOOLEAN NOT NULL DEFAULT 0",
            ),
            (
                "SELECT recovery_webhook_url FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN recovery_webhook_url VARCHAR(512) NOT NULL DEFAULT ''",
            ),
            (
                "SELECT expected_status_code FROM applications LIMIT 1",
                "ALTER TABLE applications ADD COLUMN expected_status_code INTEGER NOT NULL DEFAULT 200",
            ),
        ]:
            try:
                await conn.execute(text(check_sql))
            except Exception:  # noqa: BLE001
                await conn.execute(text(alter_sql))

    async with AsyncSessionLocal() as session:
        await seed_default_admin(session)
        await ensure_default_policies(session)
        await ensure_alert_settings(session, settings)

    if settings.environment != "test":
        fastapi_app.state.runtime.orchestrator.start()

    yield
    await fastapi_app.state.runtime.orchestrator.stop()
    logger.info("Shutting down Self-Healing Platform backend")


app = FastAPI(
    title="AutoMend",
    description="MAPE-K autonomous fault detection, root-cause diagnosis, recovery, and verification.",
    version="1.0.0",
    lifespan=lifespan,
)
app.state.runtime = create_runtime()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(api_router)


@app.get("/health")
async def health() -> dict[str, Any]:
    """Return platform health and database connectivity status."""
    db_ok = await check_db_health()
    return {
        "status": "healthy" if db_ok else "degraded",
        "database": "connected" if db_ok else "disconnected",
        "environment": settings.environment,
    }


@app.get("/metrics")
async def prometheus_metrics() -> Response:
    """Expose platform and target application Prometheus metrics."""
    return PlainTextResponse(generate_latest().decode("utf-8"), media_type=CONTENT_TYPE_LATEST)


@app.get("/")
async def root() -> dict[str, str]:
    """Return basic service metadata."""
    return {
        "name": "Web Application Self-Healing Platform",
        "version": "1.0.0",
        "status": "running",
    }
