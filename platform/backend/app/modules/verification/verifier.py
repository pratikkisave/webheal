"""Verification Module: validates recovery health and updates incident MTTR/escalation."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.modules.knowledge.models import Application, Incident, RecoveryActionLog

logger = logging.getLogger("selfheal.verification")


class RecoveryVerifier:
    """Polls target application health after a recovery action to confirm stability."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    async def verify_health(
        self,
        app: Application,
        window_seconds: float | None = None,
        poll_seconds: float | None = None,
        required_successes: int = 2,
    ) -> tuple[bool, str]:
        """Poll health endpoint within window_seconds until required_successes consecutive 200s."""
        window = (
            float(self.settings.verification_window_seconds)
            if window_seconds is None
            else window_seconds
        )
        interval = (
            float(self.settings.verification_poll_seconds)
            if poll_seconds is None
            else poll_seconds
        )
        deadline = time.monotonic() + max(0.2, window)
        consecutive_ok = 0
        last_reason = "no_checks_completed"

        async with httpx.AsyncClient(timeout=3.0) as client:
            while True:
                try:
                    resp = await client.get(app.health_url)
                    if resp.status_code == 200:
                        consecutive_ok += 1
                        last_reason = "HTTP 200 healthy"
                        if consecutive_ok >= required_successes:
                            return True, f"Verified healthy ({consecutive_ok} consecutive checks)"
                    else:
                        consecutive_ok = 0
                        last_reason = f"HTTP {resp.status_code}"
                except httpx.HTTPError as exc:
                    consecutive_ok = 0
                    last_reason = f"Connection error: {exc}"

                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                await asyncio.sleep(min(interval, remaining))

        return False, f"Verification timed out after {window:.1f}s ({last_reason})"

    async def finalize_action_and_incident(
        self,
        session: AsyncSession,
        app: Application,
        incident: Incident,
        action_log: RecoveryActionLog,
        healthy: bool,
        verification_note: str,
    ) -> None:
        """Record verification outcome on the action log and resolve incident if healthy."""
        now = datetime.now(timezone.utc)
        action_log.verified_healthy = healthy
        action_log.verified_at = now
        if verification_note:
            action_log.details = f"{action_log.details} | Verify: {verification_note}".strip(" |")

        if healthy:
            detected_at = incident.detected_at
            if detected_at.tzinfo is None:
                detected_at = detected_at.replace(tzinfo=timezone.utc)
            incident.status = "RESOLVED"
            incident.resolved_at = now
            incident.mttr_seconds = round(max(0.0, (now - detected_at).total_seconds()), 3)
            incident.resolved_by_action = action_log.action_name
            incident.auto_recovered = not action_log.dry_run
            app.status = "UP"
            logger.info(
                "Incident #%d RESOLVED via '%s' (MTTR=%.2fs)",
                incident.id,
                action_log.action_name,
                incident.mttr_seconds,
            )

        await session.commit()

    async def escalate_incident(
        self, session: AsyncSession, app: Application, incident: Incident
    ) -> None:
        """Mark incident ESCALATED after recovery retries are exhausted."""
        incident.status = "ESCALATED"
        incident.auto_recovered = False
        app.status = "DOWN"
        await session.commit()
        logger.error(
            "Incident #%d ESCALATED for %s (%s): automatic recovery failed",
            incident.id,
            app.name,
            incident.fault_type,
        )
