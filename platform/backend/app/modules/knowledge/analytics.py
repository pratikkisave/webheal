"""Knowledge base analytics: availability %, MTTD, MTTR, auto-recovery %, and action stats."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.knowledge.models import (
    Application,
    Incident,
    MetricSample,
    RecoveryActionLog,
)


class KnowledgeAnalytics:
    """Computes reliability, SLA, and recovery effectiveness reports from stored incidents & metrics."""

    async def compute_summary(self, session: AsyncSession) -> dict[str, Any]:
        """Compute platform-wide and per-app availability, MTTD, MTTR, and auto-recovery stats."""
        apps = (await session.execute(select(Application).order_by(Application.id))).scalars().all()
        samples = (await session.execute(select(MetricSample))).scalars().all()
        incidents = (await session.execute(select(Incident))).scalars().all()
        action_logs = (await session.execute(select(RecoveryActionLog))).scalars().all()

        # Availability per app from metric samples
        app_samples: dict[int, list[MetricSample]] = defaultdict(list)
        for s in samples:
            app_samples[s.app_id].append(s)

        per_app: list[dict[str, Any]] = []
        total_samples = len(samples)
        healthy_samples = sum(1 for s in samples if s.health_ok)

        for app in apps:
            rows = app_samples.get(app.id, [])
            ok_count = sum(1 for s in rows if s.health_ok)
            avail = round((ok_count / len(rows)) * 100.0, 2) if rows else 100.0
            per_app.append(
                {
                    "app_id": app.id,
                    "app_name": app.name,
                    "status": app.status,
                    "total_samples": len(rows),
                    "healthy_samples": ok_count,
                    "availability_percent": avail,
                }
            )

        global_availability = (
            round((healthy_samples / total_samples) * 100.0, 2) if total_samples > 0 else 100.0
        )

        # Incident MTTD / MTTR / Auto-recovery %
        mttd_vals = [i.mttd_seconds for i in incidents if i.mttd_seconds is not None]
        mttr_vals = [i.mttr_seconds for i in incidents if i.mttr_seconds is not None]
        auto_mttr_vals = [
            i.mttr_seconds for i in incidents if i.auto_recovered and i.mttr_seconds is not None
        ]
        manual_mttr_vals = [
            i.mttr_seconds
            for i in incidents
            if not i.auto_recovered and i.mttr_seconds is not None
        ]

        total_incidents = len(incidents)
        auto_recovered_count = sum(1 for i in incidents if i.auto_recovered)
        resolved_count = sum(1 for i in incidents if i.status == "RESOLVED")
        escalated_count = sum(1 for i in incidents if i.status == "ESCALATED")

        avg_mttd = round(sum(mttd_vals) / len(mttd_vals), 3) if mttd_vals else 0.0
        avg_mttr = round(sum(mttr_vals) / len(mttr_vals), 3) if mttr_vals else 0.0
        avg_auto_mttr = (
            round(sum(auto_mttr_vals) / len(auto_mttr_vals), 3) if auto_mttr_vals else avg_mttr
        )
        # Industry/baseline manual intervention reference if no manual MTTR samples recorded yet
        avg_manual_mttr = (
            round(sum(manual_mttr_vals) / len(manual_mttr_vals), 3)
            if manual_mttr_vals
            else round(max(300.0, avg_auto_mttr * 12.0), 1)
        )
        auto_recovery_pct = (
            round((auto_recovered_count / total_incidents) * 100.0, 2)
            if total_incidents > 0
            else 0.0
        )

        # Action success rate breakdown
        action_stats_map: dict[str, dict[str, int]] = defaultdict(
            lambda: {"total": 0, "succeeded": 0, "verified_healthy": 0}
        )
        for log in action_logs:
            entry = action_stats_map[log.action_name]
            entry["total"] += 1
            if log.success:
                entry["succeeded"] += 1
            if log.verified_healthy:
                entry["verified_healthy"] += 1

        action_stats = [
            {
                "action_name": name,
                "total_attempts": stats["total"],
                "executed_ok": stats["succeeded"],
                "verified_healthy": stats["verified_healthy"],
                "success_rate_percent": round(
                    (stats["verified_healthy"] / stats["total"]) * 100.0, 2
                )
                if stats["total"] > 0
                else 0.0,
            }
            for name, stats in sorted(action_stats_map.items())
        ]

        fault_counts: dict[str, int] = defaultdict(int)
        for inc in incidents:
            fault_counts[inc.fault_type] += 1

        return {
            "availability_percent": global_availability,
            "total_incidents": total_incidents,
            "resolved_incidents": resolved_count,
            "escalated_incidents": escalated_count,
            "auto_recovered_count": auto_recovered_count,
            "auto_recovery_percent": auto_recovery_pct,
            "average_mttd_seconds": avg_mttd,
            "average_mttr_seconds": avg_mttr,
            "comparison": {
                "automatic_avg_mttr_seconds": avg_auto_mttr,
                "manual_avg_mttr_seconds": avg_manual_mttr,
                "manual_is_baseline_estimate": len(manual_mttr_vals) == 0,
            },
            "per_app": per_app,
            "action_stats": action_stats,
            "fault_distribution": dict(fault_counts),
        }
