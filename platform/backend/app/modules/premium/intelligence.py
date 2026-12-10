"""Premium SRE/AIOps Agent features: SLO error budgets, trend forecasting, and postmortem synthesis."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import numpy as np
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.knowledge.models import Application, Incident, MetricSample, RecoveryActionLog


class PremiumAgentSuite:
    """Provides predictive health risk scoring, SLO burn-rate tracking, and automated postmortems."""

    def __init__(self, slo_target_percent: float = 99.5) -> None:
        self.slo_target_percent = slo_target_percent

    @staticmethod
    def _predict_breach_minutes(
        values: list[float], timestamps: list[datetime], threshold: float, interval_sec: float = 10.0
    ) -> tuple[float, float | None]:
        """Fit linear slope (units/min) and estimate minutes until threshold breach."""
        if len(values) < 5:
            return 0.0, None
        arr = np.array(values, dtype=float)
        if len(timestamps) == len(values):
            t0 = timestamps[0]
            mins = np.array(
                [max(0.0, (ts - t0).total_seconds() / 60.0) for ts in timestamps], dtype=float
            )
        else:
            mins = np.arange(len(values), dtype=float) * (interval_sec / 60.0)

        if float(np.ptp(mins)) < 1e-6:
            return 0.0, None

        slope, _ = np.polyfit(mins, arr, 1)
        slope = float(slope)
        current = float(arr[-1])
        if slope <= 0.1 or current >= threshold:
            return round(slope, 3), (0.0 if current >= threshold else None)

        eta_min = (threshold - current) / slope
        if eta_min > 240.0:
            return round(slope, 3), None
        return round(slope, 3), round(eta_min, 1)

    async def compute_insights(
        self, session: AsyncSession, monitor_interval_seconds: int = 10
    ) -> dict[str, Any]:
        """Compute per-app SLO error budgets, burn rates, and predictive breach warnings."""
        apps = (await session.execute(select(Application).order_by(Application.id))).scalars().all()
        app_insights: list[dict[str, Any]] = []
        allowed_error_fraction = max(1e-5, (100.0 - self.slo_target_percent) / 100.0)

        for app in apps:
            rows = (
                await session.execute(
                    select(MetricSample)
                    .where(MetricSample.app_id == app.id)
                    .order_by(desc(MetricSample.timestamp))
                    .limit(40)
                )
            ).scalars().all()
            samples = list(reversed(rows))

            total = len(samples)
            unhealthy = sum(1 for s in samples if not s.health_ok)
            avail = round(((total - unhealthy) / total) * 100.0, 2) if total > 0 else 100.0
            error_fraction = (unhealthy / total) if total > 0 else 0.0
            burn_rate = round(error_fraction / allowed_error_fraction, 2)
            budget_consumed = round(min(100.0, (error_fraction / allowed_error_fraction) * 100.0), 1)
            budget_remaining = round(max(0.0, 100.0 - budget_consumed), 1)

            timestamps = [s.timestamp for s in samples]
            mem_slope, mem_eta = self._predict_breach_minutes(
                [float(s.memory_percent) for s in samples], timestamps, 90.0, float(monitor_interval_seconds)
            )
            cpu_slope, cpu_eta = self._predict_breach_minutes(
                [float(s.cpu_percent) for s in samples], timestamps, 85.0, float(monitor_interval_seconds)
            )
            lat_slope, lat_eta = self._predict_breach_minutes(
                [float(s.response_time_ms) for s in samples], timestamps, 2000.0, float(monitor_interval_seconds)
            )

            warnings: list[str] = []
            risk_score = 10 if app.status == "UP" else (55 if app.status == "DEGRADED" else 90)
            if mem_eta is not None:
                warnings.append(
                    f"Memory trending +{mem_slope}%/min (predicted >90% breach in {mem_eta} min)"
                )
                risk_score = max(risk_score, 72)
            if cpu_eta is not None:
                warnings.append(
                    f"CPU trending +{cpu_slope}%/min (predicted >85% breach in {cpu_eta} min)"
                )
                risk_score = max(risk_score, 68)
            if lat_eta is not None:
                warnings.append(
                    f"Latency trending +{lat_slope}ms/min (predicted >2000ms breach in {lat_eta} min)"
                )
                risk_score = max(risk_score, 65)
            if burn_rate >= 2.0:
                warnings.append(f"High SLO error-budget burn rate ({burn_rate}x)")
                risk_score = max(risk_score, 75)

            app_insights.append(
                {
                    "app_id": app.id,
                    "app_name": app.name,
                    "status": app.status,
                    "slo_target_percent": self.slo_target_percent,
                    "current_availability_percent": avail,
                    "error_budget_remaining_percent": budget_remaining,
                    "burn_rate": burn_rate,
                    "risk_score": min(100, risk_score),
                    "trends": {
                        "memory_slope_per_min": mem_slope,
                        "memory_eta_minutes": mem_eta,
                        "cpu_slope_per_min": cpu_slope,
                        "cpu_eta_minutes": cpu_eta,
                        "latency_slope_ms_per_min": lat_slope,
                        "latency_eta_minutes": lat_eta,
                    },
                    "predictive_warnings": warnings,
                }
            )

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "slo_target_percent": self.slo_target_percent,
            "applications": app_insights,
        }

    async def generate_postmortem(
        self, session: AsyncSession, incident_id: int
    ) -> dict[str, Any] | None:
        """Synthesize an automated post-incident postmortem report in JSON and Markdown."""
        inc = (
            await session.execute(select(Incident).where(Incident.id == incident_id))
        ).scalar_one_or_none()
        if inc is None:
            return None

        app = (
            await session.execute(select(Application).where(Application.id == inc.app_id))
        ).scalar_one_or_none()
        actions = (
            await session.execute(
                select(RecoveryActionLog)
                .where(RecoveryActionLog.incident_id == inc.id)
                .order_by(RecoveryActionLog.attempt_number)
            )
        ).scalars().all()

        app_name = app.name if app else f"app-{inc.app_id}"
        prevention_map = {
            "crash": "Add liveness probe pre-stop hooks and investigate unhandled process exceptions.",
            "hang": "Configure strict upstream timeouts, circuit breakers, and async worker pool limits.",
            "memory_leak": "Profile object allocations/heap growth and enforce container memory limits with graceful restarts.",
            "overload": "Enable horizontal replica autoscaling and Redis response caching for hot endpoints.",
            "db_failure": "Configure connection-pool keepalives, retries with exponential backoff, and standby DB failover.",
            "bad_deployment": "Require canary health gates before promoting new container image tags.",
        }
        recommendation = prevention_map.get(
            inc.fault_type, "Review telemetry thresholds and recovery policy ordering."
        )

        timeline_md = "\n".join(
            [
                f"- **Detected**: {inc.detected_at.isoformat()} (`MTTD={inc.mttd_seconds}s`)",
                f"- **Diagnosed**: {inc.diagnosed_at.isoformat() if inc.diagnosed_at else '-'} — `{inc.fault_type}` (confidence {inc.diagnosis_confidence:.2f})",
                *[
                    f"- **Action #{a.attempt_number}**: `{a.action_name}` (`success={a.success}`, `verified={a.verified_healthy}`) — {a.details}"
                    for a in actions
                ],
                f"- **Outcome**: `{inc.status}` (`MTTR={inc.mttr_seconds}s`, `auto_recovered={inc.auto_recovered}`)",
            ]
        )

        markdown = (
            f"# Postmortem: Incident #{inc.id} — {app_name} ({inc.fault_type})\n\n"
            f"- **Severity**: {inc.severity}\n"
            f"- **Status**: {inc.status}\n"
            f"- **Resolved By**: `{inc.resolved_by_action or 'manual/pending'}`\n"
            f"- **MTTD / MTTR**: {inc.mttd_seconds}s / {inc.mttr_seconds}s\n\n"
            f"## Timeline\n{timeline_md}\n\n"
            f"## Preventive Action Item\n- {recommendation}\n"
        )

        return {
            "incident_id": inc.id,
            "app_name": app_name,
            "fault_type": inc.fault_type,
            "status": inc.status,
            "mttd_seconds": inc.mttd_seconds,
            "mttr_seconds": inc.mttr_seconds,
            "recommendation": recommendation,
            "markdown": markdown,
        }
