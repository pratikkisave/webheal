"""Rule-based root-cause classifier over telemetry trends, faults, and logs."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.detection.schemas import FaultEvent
from app.modules.diagnosis.schemas import DiagnosisResult
from app.modules.knowledge.models import Application, MetricSample
from app.modules.monitoring.schemas import MetricSnapshot

logger = logging.getLogger("selfheal.diagnosis")


class RootCauseDiagnoser:
    """Classifies detected faults into actionable root causes using decision rules."""

    @staticmethod
    def _is_memory_rising(history: list[MetricSample], current_mem: float) -> tuple[bool, float]:
        """Check whether memory usage shows a rising trend across recent samples."""
        if len(history) < 3:
            return False, 0.0
        values = [float(sample.memory_percent) for sample in history[-5:]] + [current_mem]
        non_decreasing_steps = sum(
            1 for idx in range(1, len(values)) if values[idx] >= values[idx - 1]
        )
        delta = values[-1] - values[0]
        rising = non_decreasing_steps >= len(values) - 2 and delta >= 5.0
        return rising, round(delta, 2)

    async def diagnose(
        self,
        session: AsyncSession,
        app: Application,
        snapshot: MetricSnapshot,
        faults: list[FaultEvent],
    ) -> DiagnosisResult | None:
        """Analyze faults, recent metric history, and logs to infer root cause."""
        if not faults:
            return None

        rows = (
            await session.execute(
                select(MetricSample)
                .where(MetricSample.app_id == app.id)
                .order_by(desc(MetricSample.timestamp))
                .limit(10)
            )
        ).scalars().all()
        history = list(reversed(rows))

        logs_joined = "\n".join(snapshot.recent_logs).lower()
        fault_types = {f.fault_type for f in faults}
        max_severity = "CRITICAL" if any(f.severity == "CRITICAL" for f in faults) else "HIGH"
        now = datetime.now(timezone.utc)

        chaos_meta = (
            snapshot.raw_meta.get("info_payload", {}).get("chaos", {})
            if isinstance(snapshot.raw_meta, dict)
            else {}
        )
        health_reason = (
            snapshot.raw_meta.get("health_payload", {}).get("reason", "")
            if isinstance(snapshot.raw_meta, dict)
            else ""
        )

        # Rule 1: Bad deployment (image tag changed from last stable image + health/errors failing)
        if (
            app.image
            and app.last_stable_image
            and app.image != app.last_stable_image
            and (not snapshot.health_ok or snapshot.error_rate > 0.05)
        ):
            return DiagnosisResult(
                app_id=app.id,
                app_name=app.name,
                fault_type="bad_deployment",
                confidence=0.93,
                severity="CRITICAL",
                diagnosed_at=now,
                summary=(
                    f"Health/error failure immediately following image change "
                    f"({app.last_stable_image} -> {app.image})"
                ),
                evidence={
                    "current_image": app.image,
                    "last_stable_image": app.last_stable_image,
                    "health_ok": snapshot.health_ok,
                    "error_rate": snapshot.error_rate,
                    "detected_faults": list(fault_types),
                },
            )

        # Rule 2: Crash (container exited/dead/not_found, connection refused, or crashed state)
        # Checked before db_failure because an unreachable process cannot report DB health.
        container_crashed = snapshot.container_status in {"exited", "dead", "not_found", "restarting"}
        conn_refused = snapshot.status_code == 0 and any(
            kw in logs_joined
            for kw in ("connection error", "refused", "connecterror", "all connection attempts failed", "eof")
        )
        if container_crashed or health_reason == "application_crashed" or conn_refused:
            confidence = 0.97 if container_crashed else 0.91
            return DiagnosisResult(
                app_id=app.id,
                app_name=app.name,
                fault_type="crash",
                confidence=confidence,
                severity="CRITICAL",
                diagnosed_at=now,
                summary=(
                    f"Target service crashed or stopped responding "
                    f"(container_status={snapshot.container_status}, status_code={snapshot.status_code})"
                ),
                evidence={
                    "container_status": snapshot.container_status,
                    "status_code": snapshot.status_code,
                    "health_reason": health_reason,
                    "connection_refused": conn_refused,
                    "detected_faults": list(fault_types),
                },
            )

        # Rule 3: Database failure
        db_log_hit = any(
            kw in logs_joined
            for kw in ("database", "postgres", "asyncpg", "connection lost", "db_disconnected")
        )
        if (
            not snapshot.db_connected
            or "database_disconnected" in fault_types
            or health_reason == "database_disconnected"
            or db_log_hit
        ):
            confidence = 0.96 if (not snapshot.db_connected and db_log_hit) else 0.9
            return DiagnosisResult(
                app_id=app.id,
                app_name=app.name,
                fault_type="db_failure",
                confidence=confidence,
                severity="CRITICAL",
                diagnosed_at=now,
                summary="Target application lost connectivity to PostgreSQL database.",
                evidence={
                    "db_connected": snapshot.db_connected,
                    "health_reason": health_reason,
                    "db_log_matched": db_log_hit,
                    "detected_faults": list(fault_types),
                },
            )

        # Rule 4: Memory leak (rising memory trend or OOM / leak log)
        mem_rising, mem_delta = self._is_memory_rising(history, snapshot.memory_percent)
        oom_log = any(
            kw in logs_joined
            for kw in ("outofmemory", "out of memory", "oom", "memory-leak", "leaked")
        )
        leaked_mb = float(chaos_meta.get("leaked_memory_mb", 0.0)) if chaos_meta else 0.0
        if (
            "high_memory" in fault_types
            or (mem_rising and snapshot.memory_percent >= 75.0)
            or oom_log
            or leaked_mb > 0
        ):
            confidence = 0.94 if (mem_rising and (oom_log or snapshot.memory_percent > 85)) else 0.85
            return DiagnosisResult(
                app_id=app.id,
                app_name=app.name,
                fault_type="memory_leak",
                confidence=confidence,
                severity=max_severity,
                diagnosed_at=now,
                summary=(
                    f"Memory leak suspected (memory={snapshot.memory_percent:.1f}%, "
                    f"trend_delta=+{mem_delta:.1f}%, leaked_mb={leaked_mb:.1f})"
                ),
                evidence={
                    "memory_percent": snapshot.memory_percent,
                    "memory_rising": mem_rising,
                    "memory_delta_pct": mem_delta,
                    "oom_log_matched": oom_log,
                    "leaked_memory_mb": leaked_mb,
                    "detected_faults": list(fault_types),
                },
            )

        # Rule 5: Hang / unresponsive (timeout or high latency while container running)
        timeout_hit = "timeout" in logs_joined or (snapshot.status_code == 0 and not container_crashed)
        if (
            "high_latency" in fault_types
            or timeout_hit
            or snapshot.response_time_ms >= 2000.0
        ):
            confidence = 0.91 if timeout_hit else 0.84
            return DiagnosisResult(
                app_id=app.id,
                app_name=app.name,
                fault_type="hang",
                confidence=confidence,
                severity="HIGH",
                diagnosed_at=now,
                summary=(
                    f"Target application is hanging/unresponsive "
                    f"(response_time={snapshot.response_time_ms:.1f}ms)"
                ),
                evidence={
                    "response_time_ms": snapshot.response_time_ms,
                    "timeout_hit": timeout_hit,
                    "cpu_percent": snapshot.cpu_percent,
                    "detected_faults": list(fault_types),
                },
            )

        # Rule 6: Overload / traffic spike (high CPU, elevated error rate, or multivariate anomaly)
        return DiagnosisResult(
            app_id=app.id,
            app_name=app.name,
            fault_type="overload",
            confidence=0.82,
            severity=max_severity,
            diagnosed_at=now,
            summary=(
                f"Service overload / spike detected "
                f"(cpu={snapshot.cpu_percent:.1f}%, error_rate={snapshot.error_rate:.2f}, "
                f"rt={snapshot.response_time_ms:.1f}ms)"
            ),
            evidence={
                "cpu_percent": snapshot.cpu_percent,
                "error_rate": snapshot.error_rate,
                "response_time_ms": snapshot.response_time_ms,
                "detected_faults": list(fault_types),
                "fault_sources": [f.source for f in faults],
            },
        )
