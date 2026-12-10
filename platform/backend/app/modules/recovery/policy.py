"""Recovery policy engine: defaults, DB persistence, cooldowns, and preferred-action ranking."""

from __future__ import annotations

import logging
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.knowledge.models import Incident, RecoveryActionLog, RecoveryPolicy

logger = logging.getLogger("selfheal.recovery.policy")

DEFAULT_POLICIES: dict[str, list[str]] = {
    "crash": ["restart_service", "reroute_traffic", "rollback"],
    "hang": ["restart_service", "clear_cache", "reroute_traffic"],
    "memory_leak": ["restart_service", "scale_out", "reroute_traffic"],
    "overload": ["scale_out", "clear_cache", "reroute_traffic"],
    "db_failure": ["reconnect_db", "restart_service", "reroute_traffic"],
    "bad_deployment": ["rollback", "reroute_traffic", "restart_service"],
}


async def ensure_default_policies(session: AsyncSession) -> list[RecoveryPolicy]:
    """Seed default fault_type -> ordered actions policies if missing."""
    existing = (await session.execute(select(RecoveryPolicy))).scalars().all()
    existing_types = {p.fault_type for p in existing}

    created: list[RecoveryPolicy] = []
    for fault_type, actions in DEFAULT_POLICIES.items():
        if fault_type not in existing_types:
            policy = RecoveryPolicy(
                fault_type=fault_type,
                actions=actions,
                cooldown_seconds=30,
                max_attempts=3,
                enabled=True,
            )
            session.add(policy)
            created.append(policy)
    if created:
        await session.flush()
    return list(existing) + created


class PolicyEngine:
    """Selects and orders recovery actions while enforcing cooldowns and max attempts."""

    async def get_policy(
        self, session: AsyncSession, fault_type: str
    ) -> RecoveryPolicy | None:
        """Fetch an enabled policy for fault_type, seeding defaults if needed."""
        await ensure_default_policies(session)
        return (
            await session.execute(
                select(RecoveryPolicy).where(
                    RecoveryPolicy.fault_type == fault_type,
                    RecoveryPolicy.enabled.is_(True),
                )
            )
        ).scalar_one_or_none()

    async def get_ordered_actions(
        self, session: AsyncSession, fault_type: str
    ) -> tuple[list[str], RecoveryPolicy | None]:
        """Return policy actions ordered by historical verification success for this fault_type."""
        policy = await self.get_policy(session, fault_type)
        if policy is None:
            return ["restart_service"], None

        base_actions = list(policy.actions)
        # Count which actions previously resolved this fault_type
        stmt = (
            select(RecoveryActionLog.action_name)
            .join(Incident, RecoveryActionLog.incident_id == Incident.id)
            .where(
                Incident.fault_type == fault_type,
                RecoveryActionLog.verified_healthy.is_(True),
                RecoveryActionLog.dry_run.is_(False),
            )
        )
        rows = (await session.execute(stmt)).scalars().all()
        if not rows:
            return base_actions, policy

        counts = Counter(rows)
        index_map = {action: idx for idx, action in enumerate(base_actions)}
        ordered = sorted(
            base_actions,
            key=lambda act: (-counts.get(act, 0), index_map.get(act, 999)),
        )
        return ordered, policy

    async def is_in_cooldown(
        self,
        session: AsyncSession,
        app_id: int,
        cooldown_seconds: int,
        current_incident_id: int | None = None,
    ) -> bool:
        """Return True if a prior recovery action on this app happened within cooldown_seconds."""
        if cooldown_seconds <= 0:
            return False

        stmt = (
            select(RecoveryActionLog)
            .where(RecoveryActionLog.app_id == app_id)
            .order_by(desc(RecoveryActionLog.executed_at))
            .limit(1)
        )
        last_action = (await session.execute(stmt)).scalar_one_or_none()
        if last_action is None:
            return False
        if current_incident_id is not None and last_action.incident_id == current_incident_id:
            return False

        executed_at = last_action.executed_at
        if executed_at.tzinfo is None:
            executed_at = executed_at.replace(tzinfo=timezone.utc)
        cutoff = datetime.now(timezone.utc) - timedelta(seconds=cooldown_seconds)
        return executed_at > cutoff
