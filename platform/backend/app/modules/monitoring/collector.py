"""Monitoring collector: HTTP health probes, Docker stats/logs, Prometheus metrics, and DB persistence."""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timezone
from typing import Any

import httpx
import psutil
from prometheus_client import Counter, Gauge
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.knowledge.models import Application, MetricSample, ThresholdRule
from app.modules.monitoring.docker_inspector import DockerInspector
from app.modules.monitoring.schemas import MetricSnapshot

logger = logging.getLogger("selfheal.monitoring.collector")

TARGET_UP_GAUGE = Gauge(
    "platform_target_up",
    "Target application availability (1=UP, 0.5=DEGRADED, 0=DOWN)",
    ["app_name"],
)
TARGET_RESPONSE_TIME_GAUGE = Gauge(
    "platform_target_response_time_ms",
    "Target application health endpoint response time in milliseconds",
    ["app_name"],
)
TARGET_CPU_GAUGE = Gauge(
    "platform_target_cpu_percent",
    "Target container CPU utilization percentage",
    ["app_name"],
)
TARGET_MEMORY_GAUGE = Gauge(
    "platform_target_memory_percent",
    "Target container memory utilization percentage",
    ["app_name"],
)
TARGET_DISK_GAUGE = Gauge(
    "platform_target_disk_percent",
    "Host disk utilization percentage",
    ["app_name"],
)
TARGET_ERROR_RATE_GAUGE = Gauge(
    "platform_target_error_rate",
    "Target application observed HTTP 5xx error rate (0.0 - 1.0)",
    ["app_name"],
)
TARGET_DB_CONNECTED_GAUGE = Gauge(
    "platform_target_db_connected",
    "Target application database connectivity (1=connected, 0=disconnected)",
    ["app_name"],
)
MONITORING_CYCLES_TOTAL = Counter(
    "platform_monitoring_cycles_total",
    "Total monitoring checks executed",
    ["app_name"],
)


DEFAULT_RULES: list[dict[str, Any]] = [
    {
        "metric_name": "cpu_percent",
        "operator": "gt",
        "threshold_value": 85.0,
        "consecutive_required": 3,
        "severity": "HIGH",
    },
    {
        "metric_name": "memory_percent",
        "operator": "gt",
        "threshold_value": 90.0,
        "consecutive_required": 1,
        "severity": "CRITICAL",
    },
    {
        "metric_name": "error_rate",
        "operator": "gt",
        "threshold_value": 0.05,
        "consecutive_required": 2,
        "severity": "HIGH",
    },
    {
        "metric_name": "response_time_ms",
        "operator": "gt",
        "threshold_value": 2000.0,
        "consecutive_required": 2,
        "severity": "HIGH",
    },
    {
        "metric_name": "health_ok",
        "operator": "eq",
        "threshold_value": 0.0,
        "consecutive_required": 1,
        "severity": "CRITICAL",
    },
    {
        "metric_name": "db_connected",
        "operator": "eq",
        "threshold_value": 0.0,
        "consecutive_required": 1,
        "severity": "CRITICAL",
    },
]


async def ensure_default_rules(session: AsyncSession, app_id: int) -> list[ThresholdRule]:
    """Seed default threshold rules for an application if none exist."""
    existing = (
        await session.execute(select(ThresholdRule).where(ThresholdRule.app_id == app_id))
    ).scalars().all()
    if existing:
        return list(existing)

    created: list[ThresholdRule] = []
    for spec in DEFAULT_RULES:
        rule = ThresholdRule(app_id=app_id, **spec)
        session.add(rule)
        created.append(rule)
    await session.flush()
    return created


class MonitoringService:
    """Collects HTTP, DB, Docker, and system metrics for registered applications."""

    def __init__(
        self,
        docker_inspector: DockerInspector | None = None,
        http_timeout_seconds: float = 5.0,
    ) -> None:
        self.docker_inspector = docker_inspector or DockerInspector()
        self.http_timeout_seconds = http_timeout_seconds
        self._last_error_counts: dict[int, tuple[int, int]] = {}

    @staticmethod
    def _disk_usage_percent() -> float:
        """Read root filesystem disk utilization percentage."""
        root_path = os.path.abspath(os.sep)
        return round(float(psutil.disk_usage(root_path).percent), 2)

    async def _probe_http(self, app: Application) -> dict[str, Any]:
        """Probe target health endpoint and optional /info telemetry endpoint."""
        health_ok = False
        status_code = 0
        db_connected = True
        error_rate = 0.0
        extra_logs: list[str] = []
        raw_meta: dict[str, Any] = {}

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=self.http_timeout_seconds) as client:
            try:
                resp = await client.get(app.health_url)
                elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
                status_code = resp.status_code
                expected = getattr(app, "expected_status_code", 200) or 200
                health_ok = status_code == expected or (expected == 200 and status_code == 200)
                try:
                    body = resp.json()
                    raw_meta["health_payload"] = body
                    db_state = body.get("db")
                    if db_state is not None:
                        db_connected = db_state == "connected"
                    else:
                        db_connected = health_ok
                    if not health_ok:
                        reason = body.get("reason", f"HTTP {status_code}")
                        extra_logs.append(f"Health probe failed ({status_code}): {reason}")
                except ValueError:
                    db_connected = health_ok
            except httpx.TimeoutException:
                elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
                extra_logs.append(
                    f"Health probe timeout after {self.http_timeout_seconds:.1f}s"
                )
            except httpx.HTTPError as exc:
                elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
                extra_logs.append(f"Health probe connection error: {exc}")

            # Best-effort fetch of /info for error rate & chaos indicators
            info_url = f"{app.base_url.rstrip('/')}/info"
            try:
                info_resp = await client.get(info_url, timeout=2.0)
                if info_resp.status_code == 200:
                    info_body = info_resp.json()
                    raw_meta["info_payload"] = info_body
                    total_req = int(info_body.get("total_requests", 0))
                    total_err = int(info_body.get("total_errors", 0))
                    prev_req, prev_err = self._last_error_counts.get(app.id, (0, 0))
                    delta_req = max(0, total_req - prev_req)
                    delta_err = max(0, total_err - prev_err)
                    self._last_error_counts[app.id] = (total_req, total_err)

                    if delta_req > 0:
                        error_rate = round(delta_err / delta_req, 4)
                    else:
                        error_rate = float(info_body.get("observed_error_rate", 0.0))

                    chaos = info_body.get("chaos", {})
                    if chaos.get("configured_error_rate", 0) > error_rate:
                        error_rate = float(chaos["configured_error_rate"])
                    if chaos.get("leaked_memory_mb", 0) > 0:
                        extra_logs.append(
                            f"OutOfMemory warning: target leaked {chaos['leaked_memory_mb']} MB"
                        )
                    if chaos.get("cpu_spike_active"):
                        extra_logs.append("High CPU utilization spike active on target")
                    if chaos.get("db_disconnected"):
                        db_connected = False
                        extra_logs.append("ERROR: Database connection lost on target")
            except httpx.HTTPError:
                pass

        return {
            "health_ok": health_ok,
            "status_code": status_code,
            "response_time_ms": elapsed_ms,
            "db_connected": db_connected,
            "error_rate": error_rate,
            "extra_logs": extra_logs,
            "raw_meta": raw_meta,
        }

    @staticmethod
    def _derive_app_status(snapshot: MetricSnapshot) -> str:
        """Compute high-level UP / DEGRADED / DOWN status from telemetry."""
        if not snapshot.health_ok or snapshot.container_status in {"exited", "dead", "not_found"}:
            return "DOWN"
        if (
            snapshot.error_rate > 0.05
            or snapshot.response_time_ms > 2000.0
            or snapshot.cpu_percent > 85.0
            or snapshot.memory_percent > 90.0
            or not snapshot.db_connected
        ):
            return "DEGRADED"
        return "UP"

    @staticmethod
    def _publish_prometheus(snapshot: MetricSnapshot, derived_status: str) -> None:
        """Update Prometheus gauges for the monitored application."""
        up_val = 1.0 if derived_status == "UP" else (0.5 if derived_status == "DEGRADED" else 0.0)
        TARGET_UP_GAUGE.labels(app_name=snapshot.app_name).set(up_val)
        TARGET_RESPONSE_TIME_GAUGE.labels(app_name=snapshot.app_name).set(snapshot.response_time_ms)
        TARGET_CPU_GAUGE.labels(app_name=snapshot.app_name).set(snapshot.cpu_percent)
        TARGET_MEMORY_GAUGE.labels(app_name=snapshot.app_name).set(snapshot.memory_percent)
        TARGET_DISK_GAUGE.labels(app_name=snapshot.app_name).set(snapshot.disk_percent)
        TARGET_ERROR_RATE_GAUGE.labels(app_name=snapshot.app_name).set(snapshot.error_rate)
        TARGET_DB_CONNECTED_GAUGE.labels(app_name=snapshot.app_name).set(
            1.0 if snapshot.db_connected else 0.0
        )
        MONITORING_CYCLES_TOTAL.labels(app_name=snapshot.app_name).inc()

    async def collect_for_app(
        self, session: AsyncSession, app: Application
    ) -> MetricSnapshot:
        """Collect all telemetry for a single application and persist it to DB."""
        http_data = await self._probe_http(app)
        container_data = await self.docker_inspector.inspect(app.container_name)
        disk_pct = self._disk_usage_percent()

        combined_logs = list(container_data.recent_logs) + list(http_data["extra_logs"])
        raw_meta = dict(http_data["raw_meta"])
        raw_meta["container_source"] = container_data.source
        raw_meta["restart_count"] = container_data.restart_count
        raw_meta["memory_usage_mb"] = container_data.memory_usage_mb

        now = datetime.now(timezone.utc)
        snapshot = MetricSnapshot(
            app_id=app.id,
            app_name=app.name,
            timestamp=now,
            health_ok=http_data["health_ok"],
            status_code=http_data["status_code"],
            response_time_ms=http_data["response_time_ms"],
            cpu_percent=container_data.cpu_percent,
            memory_percent=container_data.memory_percent,
            disk_percent=disk_pct,
            error_rate=http_data["error_rate"],
            db_connected=http_data["db_connected"],
            container_status=container_data.status,
            recent_logs=combined_logs,
            raw_meta=raw_meta,
        )

        sample = MetricSample(
            app_id=app.id,
            timestamp=now,
            health_ok=snapshot.health_ok,
            status_code=snapshot.status_code,
            response_time_ms=snapshot.response_time_ms,
            cpu_percent=snapshot.cpu_percent,
            memory_percent=snapshot.memory_percent,
            disk_percent=snapshot.disk_percent,
            error_rate=snapshot.error_rate,
            db_connected=snapshot.db_connected,
            container_status=snapshot.container_status,
            recent_logs="\n".join(combined_logs[-50:]),
            raw_meta=raw_meta,
        )
        session.add(sample)

        derived_status = self._derive_app_status(snapshot)
        app.status = derived_status
        if container_data.image:
            app.image = container_data.image
        await session.commit()

        self._publish_prometheus(snapshot, derived_status)
        logger.debug(
            "Collected sample for %s: status=%s health=%s rt=%.1fms cpu=%.1f%% mem=%.1f%% err=%.2f",
            app.name,
            derived_status,
            snapshot.health_ok,
            snapshot.response_time_ms,
            snapshot.cpu_percent,
            snapshot.memory_percent,
            snapshot.error_rate,
        )
        return snapshot

    async def collect_all(self, session: AsyncSession) -> list[MetricSnapshot]:
        """Collect telemetry for all active registered applications."""
        apps = (
            await session.execute(select(Application).where(Application.is_active.is_(True)))
        ).scalars().all()
        snapshots: list[MetricSnapshot] = []
        for app in apps:
            await ensure_default_rules(session, app.id)
            snapshots.append(await self.collect_for_app(session, app))
        return snapshots
