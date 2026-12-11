"""Resilient async MAPE-K loop orchestrator."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings, get_settings
from app.modules.detection.detector import FaultDetector
from app.modules.diagnosis.diagnoser import RootCauseDiagnoser
from app.modules.knowledge.models import Application, Incident, RecoveryActionLog
from app.modules.monitoring.collector import MonitoringService, ensure_default_rules
from app.modules.recovery.executor import RecoveryExecutor
from app.modules.recovery.policy import PolicyEngine, ensure_default_policies
from app.modules.verification.verifier import RecoveryVerifier

logger = logging.getLogger("selfheal.orchestrator")

EventCallback = Callable[[str, dict[str, Any]], Awaitable[None]]


class MAPEKOrchestrator:
    """Executes Monitor -> Analyze -> Plan -> Execute -> Verify over a shared Knowledge base."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        settings: Settings | None = None,
        monitoring: MonitoringService | None = None,
        detector: FaultDetector | None = None,
        diagnoser: RootCauseDiagnoser | None = None,
        policy_engine: PolicyEngine | None = None,
        executor: RecoveryExecutor | None = None,
        verifier: RecoveryVerifier | None = None,
        on_event: EventCallback | None = None,
    ) -> None:
        self.session_factory = session_factory
        self.settings = settings or get_settings()
        self.monitoring = monitoring or MonitoringService()
        self.detector = detector or FaultDetector()
        self.diagnoser = diagnoser or RootCauseDiagnoser()
        self.policy_engine = policy_engine or PolicyEngine()
        self.executor = executor or RecoveryExecutor(settings=self.settings)
        self.verifier = verifier or RecoveryVerifier(settings=self.settings)
        self.on_event = on_event
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self.cycles_completed: int = 0
        self.last_error: str | None = None

    async def _emit(self, event_type: str, payload: dict[str, Any]) -> None:
        """Safely invoke event callback without ever crashing the MAPE-K loop."""
        if self.on_event is None:
            return
        try:
            await self.on_event(event_type, payload)
        except Exception as exc:  # noqa: BLE001
            logger.exception("Event callback error (%s): %s", event_type, exc)

    async def process_application(
        self,
        session: AsyncSession,
        app: Application,
        verify_window_seconds: float | None = None,
        verify_poll_seconds: float | None = None,
        required_verify_successes: int = 2,
    ) -> dict[str, Any]:
        """Run one complete MAPE-K cycle for a single registered application."""
        result: dict[str, Any] = {
            "app_id": app.id,
            "app_name": app.name,
            "faults": [],
            "diagnosis": None,
            "incident_id": None,
            "incident_status": None,
            "actions_taken": [],
        }

        await ensure_default_rules(session, app.id)
        await ensure_default_policies(session)

        # M — Monitor
        snapshot = await self.monitoring.collect_for_app(session, app)
        await self._emit(
            "metric_sample",
            {
                "app_id": app.id,
                "owner_user_id": getattr(app, "owner_user_id", None),
                "app_name": app.name,
                "status": app.status,
                "health_ok": snapshot.health_ok,
                "status_code": snapshot.status_code,
                "response_time_ms": round(snapshot.response_time_ms, 2),
                "cpu_percent": round(snapshot.cpu_percent, 2),
                "memory_percent": round(snapshot.memory_percent, 2),
                "error_rate": round(snapshot.error_rate, 4),
                "db_connected": snapshot.db_connected,
                "maintenance_mode": bool(getattr(app, "maintenance_mode", False)),
                "timestamp": snapshot.timestamp.isoformat(),
            },
        )

        if getattr(app, "maintenance_mode", False):
            result["incident_status"] = "MAINTENANCE_MODE"
            return result

        # A1 — Analyze (Fault Detection)
        faults = await self.detector.analyze(session, snapshot)
        result["faults"] = [f.model_dump(mode="json") for f in faults]
        if not faults:
            return result

        # A2 — Analyze (Root-Cause Diagnosis)
        diagnosis = await self.diagnoser.diagnose(session, app, snapshot, faults)
        if diagnosis is None:
            return result
        result["diagnosis"] = diagnosis.model_dump(mode="json")

        detected_at = min(f.timestamp for f in faults)
        if detected_at.tzinfo is None:
            detected_at = detected_at.replace(tzinfo=timezone.utc)
        diagnosed_at = diagnosis.diagnosed_at
        if diagnosed_at.tzinfo is None:
            diagnosed_at = diagnosed_at.replace(tzinfo=timezone.utc)
        mttd = round(max(0.0, (diagnosed_at - detected_at).total_seconds()), 3)

        # K — Record Incident in Knowledge Base
        incident = Incident(
            app_id=app.id,
            fault_type=diagnosis.fault_type,
            severity=diagnosis.severity,
            status="OPEN",
            diagnosis_confidence=diagnosis.confidence,
            diagnosis_evidence=diagnosis.evidence,
            detection_evidence={"faults": [f.model_dump(mode="json") for f in faults]},
            detected_at=detected_at,
            diagnosed_at=diagnosed_at,
            mttd_seconds=mttd,
        )
        session.add(incident)
        await session.commit()
        await session.refresh(incident)
        result["incident_id"] = incident.id

        await self._emit(
            "fault_detected",
            {
                "incident_id": incident.id,
                "app_id": app.id,
                "owner_user_id": getattr(app, "owner_user_id", None),
                "app_name": app.name,
                "fault_type": diagnosis.fault_type,
                "severity": diagnosis.severity,
                "confidence": diagnosis.confidence,
                "summary": diagnosis.summary,
            },
        )

        # P — Plan (Policy Engine + Cooldown check)
        actions, policy = await self.policy_engine.get_ordered_actions(
            session, diagnosis.fault_type
        )
        cooldown = policy.cooldown_seconds if policy else self.settings.recovery_cooldown_seconds
        max_attempts = policy.max_attempts if policy else self.settings.recovery_max_attempts

        in_cooldown = await self.policy_engine.is_in_cooldown(
            session, app.id, cooldown_seconds=cooldown, current_incident_id=incident.id
        )
        if in_cooldown:
            logger.warning(
                "Cooldown active for %s; skipping automatic execution for incident #%d",
                app.name,
                incident.id,
            )
            result["incident_status"] = "OPEN_COOLDOWN"
            return result

        # E + V — Execute & Verify through ordered policy actions
        incident.status = "RECOVERING"
        await session.commit()

        planned = actions[: max(1, max_attempts)]
        for attempt_idx, action_name in enumerate(planned, start=1):
            exec_res = await self.executor.execute(action_name, app)
            action_log = RecoveryActionLog(
                incident_id=incident.id,
                app_id=app.id,
                action_name=action_name,
                attempt_number=attempt_idx,
                dry_run=exec_res.dry_run,
                success=exec_res.success,
                verified_healthy=False,
                details=exec_res.details,
                executed_at=datetime.now(timezone.utc),
            )
            session.add(action_log)
            await session.commit()
            await session.refresh(action_log)

            if exec_res.dry_run:
                healthy = True
                note = "Dry-run simulated verification pass"
            elif exec_res.success:
                healthy, note = await self.verifier.verify_health(
                    app,
                    window_seconds=verify_window_seconds,
                    poll_seconds=verify_poll_seconds,
                    required_successes=required_verify_successes,
                )
            else:
                healthy = False
                note = "Skipped health verification because execution failed"

            await self.verifier.finalize_action_and_incident(
                session, app, incident, action_log, healthy, note
            )
            result["actions_taken"].append(
                {
                    "action": action_name,
                    "attempt": attempt_idx,
                    "executed": exec_res.success,
                    "verified_healthy": healthy,
                    "details": action_log.details,
                }
            )

            if healthy:
                result["incident_status"] = "RESOLVED"
                await self._emit(
                    "incident_resolved",
                    {
                        "incident_id": incident.id,
                        "app_id": app.id,
                        "owner_user_id": getattr(app, "owner_user_id", None),
                        "app_name": app.name,
                        "fault_type": incident.fault_type,
                        "action": action_name,
                        "mttr_seconds": incident.mttr_seconds,
                    },
                )
                return result

        # Exhausted all attempts -> Escalate
        await self.verifier.escalate_incident(session, app, incident)
        result["incident_status"] = "ESCALATED"
        await self._emit(
            "incident_escalated",
            {
                "incident_id": incident.id,
                "app_id": app.id,
                "owner_user_id": getattr(app, "owner_user_id", None),
                "app_name": app.name,
                "fault_type": incident.fault_type,
                "attempts": len(planned),
            },
        )
        return result

    async def run_once(
        self,
        verify_window_seconds: float | None = None,
        verify_poll_seconds: float | None = None,
        required_verify_successes: int = 2,
    ) -> list[dict[str, Any]]:
        """Run one resilient MAPE-K cycle across all active applications."""
        results: list[dict[str, Any]] = []
        try:
            async with self.session_factory() as session:
                apps = (
                    await session.execute(
                        select(Application).where(Application.is_active.is_(True))
                    )
                ).scalars().all()
                app_ids = [a.id for a in apps]

            for app_id in app_ids:
                try:
                    async with self.session_factory() as app_session:
                        app = (
                            await app_session.execute(
                                select(Application).where(Application.id == app_id)
                            )
                        ).scalar_one_or_none()
                        if app is not None:
                            res = await self.process_application(
                                app_session,
                                app,
                                verify_window_seconds=verify_window_seconds,
                                verify_poll_seconds=verify_poll_seconds,
                                required_verify_successes=required_verify_successes,
                            )
                            results.append(res)
                except Exception as exc:  # noqa: BLE001
                    self.last_error = str(exc)
                    logger.exception("Error in MAPE-K cycle for app_id=%d: %s", app_id, exc)
        except Exception as exc:  # noqa: BLE001
            self.last_error = str(exc)
            logger.exception("Orchestrator cycle-level exception: %s", exc)
        finally:
            self.cycles_completed += 1
            await self._emit(
                "cycle_completed",
                {
                    "cycles_completed": self.cycles_completed,
                    "apps_checked": len(results),
                },
            )
        return results

    async def _loop(self) -> None:
        """Continuous async MAPE-K loop until stopped."""
        logger.info(
            "MAPE-K Orchestrator loop started (interval=%ds)",
            self.settings.monitor_interval_seconds,
        )
        while not self._stop_event.is_set():
            await self.run_once()
            try:
                await asyncio.wait_for(
                    self._stop_event.wait(),
                    timeout=float(self.settings.monitor_interval_seconds),
                )
            except asyncio.TimeoutError:
                continue
        logger.info("MAPE-K Orchestrator loop stopped")

    def start(self) -> None:
        """Start the background MAPE-K loop task if not already running."""
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._loop(), name="mapek-orchestrator")

    async def stop(self) -> None:
        """Signal the background MAPE-K loop to stop and wait for clean exit."""
        self._stop_event.set()
        if self._task is not None:
            try:
                await asyncio.wait_for(self._task, timeout=5.0)
            except asyncio.TimeoutError:
                self._task.cancel()
            self._task = None
