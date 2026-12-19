"""Context-aware Gemini AI & playbook troubleshooting advisor for unresolved faults."""

from __future__ import annotations

import logging
from typing import Any

import httpx
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.modules.knowledge.models import (
    Application,
    Incident,
    MetricSample,
    RecoveryActionLog,
    User,
)

logger = logging.getLogger("selfheal.advisor")

PLAYBOOK_SUGGESTIONS: dict[str, list[str]] = {
    "crash": [
        "Open your server/container logs (`docker logs --tail 100 <container>`) to see the exact startup crash or OOMKill (exit code 137) line.",
        "Check for missing environment variables in `.env` or a broken dependency in the latest build.",
        "Roll back to the previous stable version and confirm `/health` returns HTTP 200 before routing users.",
    ],
    "db_failure": [
        "Check that PostgreSQL is running and reachable from your web application host/network.",
        "Verify `DATABASE_URL` username, password, database name, and port in `.env`.",
        "Check active connection count (`SELECT count(*) FROM pg_stat_activity;`) in case `max_connections` is full.",
    ],
    "memory_leak": [
        "Restart the affected worker/container to free leaked RAM immediately while investigating.",
        "Profile object allocations (`tracemalloc` or `py-spy`) to locate unbounded in-memory caches or lists.",
        "Enable worker request limits (`--limit-max-requests`) and move cached data into Redis with a TTL.",
    ],
    "hang": [
        "Look for slow or blocking external API calls without timeouts inside your request handlers.",
        "Check PostgreSQL for locked queries (`pg_stat_activity` / `pg_locks`) stalling `/health`.",
        "Temporarily route traffic to the standby server via Nginx while collecting a stack trace.",
    ],
    "overload": [
        "Scale out additional replicas and ensure Nginx load-balances across all healthy instances.",
        "Enable rate limiting and Redis caching on heavy read endpoints.",
        "Optimize slow SQL queries or heavy CPU loops causing response spikes.",
    ],
    "bad_deployment": [
        "Roll back immediately to `last_stable_image` to restore service health.",
        "Verify any new database migrations (`alembic upgrade head`) and new `.env` keys are applied.",
        "Run a pre-flight `/health` check on the staging URL before promoting the new build.",
    ],
}


class TroubleshootingAdvisor:
    """Uses OpenAI or Google Gemini API (with playbook fallback) and telemetry/logs to advise users."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    @staticmethod
    def _infer_topic(message: str, fallback_fault: str | None = None) -> str:
        """Infer fault category from user question or fallback incident fault_type."""
        text = message.lower()
        if any(k in text for k in ("db", "database", "postgres", "sql", "connection")):
            return "db_failure"
        if any(k in text for k in ("memory", "oom", "leak", "ram")):
            return "memory_leak"
        if any(k in text for k in ("hang", "slow", "timeout", "stuck", "unresponsive", "latency")):
            return "hang"
        if any(k in text for k in ("traffic", "overload", "cpu", "500", "spike", "load")):
            return "overload"
        if any(k in text for k in ("deploy", "rollback", "version", "release", "image")):
            return "bad_deployment"
        if any(k in text for k in ("crash", "exit", "down", "killed", "restart")):
            return "crash"
        return fallback_fault or "crash"

    @staticmethod
    def _build_exact_error(
        app_obj: Application | None,
        incident: Incident | None,
        latest_sample: MetricSample | None,
        failed_actions: list[RecoveryActionLog],
    ) -> dict[str, Any] | None:
        """Extract exact raw error, HTTP status, failed recovery details, and log lines."""
        if incident is None and (latest_sample is None or latest_sample.health_ok):
            return None

        app_name = app_obj.name if app_obj else (f"app-{incident.app_id}" if incident else "unknown")
        raw_meta = latest_sample.raw_meta if (latest_sample and isinstance(latest_sample.raw_meta, dict)) else {}
        health_reason = (raw_meta.get("health_payload") or {}).get("reason", "")

        log_lines: list[str] = []
        if latest_sample and latest_sample.recent_logs:
            log_lines = [ln.strip() for ln in latest_sample.recent_logs.splitlines() if ln.strip()][-6:]

        failed_notes = [
            f"{a.action_name}: {a.details}"
            for a in failed_actions
            if not a.verified_healthy
        ]

        status_code = latest_sample.status_code if latest_sample else 0
        if health_reason:
            error_summary = f"HTTP {status_code}: {health_reason}"
        elif log_lines:
            error_summary = log_lines[-1]
        elif incident:
            error_summary = f"{incident.fault_type} ({incident.status})"
        else:
            error_summary = f"Health check failed (HTTP {status_code})"

        return {
            "app_name": app_name,
            "app_url": app_obj.health_url if app_obj else "",
            "incident_id": incident.id if incident else None,
            "fault_type": incident.fault_type if incident else "unknown",
            "incident_status": incident.status if incident else "DEGRADED",
            "http_status_code": status_code,
            "container_status": latest_sample.container_status if latest_sample else "unknown",
            "error_summary": error_summary,
            "failed_recovery_attempts": failed_notes,
            "log_lines": log_lines,
        }

    @staticmethod
    def _build_prompt(
        user_message: str,
        fault_type: str,
        telemetry_summary: str,
        exact_error: dict[str, Any] | None,
    ) -> str:
        """Format shared troubleshooting prompt for external LLM providers."""
        return (
            "You are a friendly, expert Site Reliability Engineer helping a web application owner "
            "understand and fix a strong error that our automated self-healing agent could not solve.\n\n"
            f"User question: {user_message}\n"
            f"Detected fault category: {fault_type}\n"
            f"Telemetry snapshot: {telemetry_summary or 'None'}\n"
            f"Exact error context: {exact_error or 'No active error captured'}\n\n"
            "Respond in clear, friendly plain English with:\n"
            "1) A short 1-2 sentence explanation of what went wrong.\n"
            "2) 3 concrete, numbered fix steps tailored to the exact error and logs above.\n"
            "Keep the answer concise and easy to follow."
        )

    async def _call_openai(
        self,
        api_key: str,
        model: str,
        user_message: str,
        exact_error: dict[str, Any] | None,
        fault_type: str,
        telemetry_summary: str,
    ) -> str | None:
        """Call OpenAI Chat Completions API and return friendly formatted advice."""
        prompt = self._build_prompt(user_message, fault_type, telemetry_summary, exact_error)
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": model or "gpt-4o-mini",
                        "messages": [
                            {
                                "role": "system",
                                "content": "You are a concise, helpful Site Reliability Engineering advisor.",
                            },
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.3,
                        "max_tokens": 500,
                    },
                )
                if resp.status_code != 200:
                    logger.warning("OpenAI API returned HTTP %s: %s", resp.status_code, resp.text[:250])
                    return None
                data = resp.json()
                choices = data.get("choices") or []
                if not choices:
                    return None
                text = (choices[0].get("message") or {}).get("content", "").strip()
                return text or None
        except Exception as exc:  # noqa: BLE001
            logger.warning("OpenAI API request failed: %s", exc)
            return None

    async def _call_gemini(
        self,
        api_key: str,
        model: str,
        user_message: str,
        exact_error: dict[str, Any] | None,
        fault_type: str,
        telemetry_summary: str,
    ) -> str | None:
        """Call Google Gemini generateContent REST API and return friendly formatted advice."""
        prompt = self._build_prompt(user_message, fault_type, telemetry_summary, exact_error)
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent"
        )
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    url,
                    params={"key": api_key},
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 500},
                    },
                )
                if resp.status_code != 200:
                    logger.warning("Gemini API returned HTTP %s: %s", resp.status_code, resp.text[:250])
                    return None
                data = resp.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    return None
                parts = candidates[0].get("content", {}).get("parts") or []
                text = "\n".join(p.get("text", "") for p in parts if p.get("text")).strip()
                return text or None
        except Exception as exc:  # noqa: BLE001
            logger.warning("Gemini API request failed: %s", exc)
            return None

    async def advise(
        self,
        session: AsyncSession,
        user: User,
        message: str,
        incident_id: int | None = None,
        app_id: int | None = None,
        runtime_settings: Settings | None = None,
    ) -> dict[str, Any]:
        """Generate user-friendly troubleshooting advice + exact error context."""
        cfg = runtime_settings or self.settings

        app_stmt = select(Application).order_by(Application.id)
        if user.role != "admin":
            app_stmt = app_stmt.where(Application.owner_user_id == user.id)
        if app_id is not None:
            app_stmt = app_stmt.where(Application.id == app_id)
        apps = (await session.execute(app_stmt)).scalars().all()
        app_map = {a.id: a for a in apps}

        target_incident: Incident | None = None
        if incident_id is not None:
            inc = (
                await session.execute(select(Incident).where(Incident.id == incident_id))
            ).scalar_one_or_none()
            if inc is not None and (user.role == "admin" or inc.app_id in app_map):
                target_incident = inc

        escalated_incidents: list[Incident] = []
        if app_map:
            esc_stmt = (
                select(Incident)
                .where(
                    Incident.app_id.in_(list(app_map.keys())),
                    Incident.status.in_(["ESCALATED", "OPEN", "OPEN_COOLDOWN"]),
                )
                .order_by(desc(Incident.detected_at))
                .limit(5)
            )
            escalated_incidents = list((await session.execute(esc_stmt)).scalars().all())

        if target_incident is None and escalated_incidents:
            target_incident = escalated_incidents[0]

        failed_actions: list[RecoveryActionLog] = []
        latest_sample: MetricSample | None = None
        target_app: Application | None = None

        if target_incident is not None:
            target_app = app_map.get(target_incident.app_id)
            failed_actions = list(
                (
                    await session.execute(
                        select(RecoveryActionLog)
                        .where(RecoveryActionLog.incident_id == target_incident.id)
                        .order_by(RecoveryActionLog.attempt_number)
                    )
                )
                .scalars()
                .all()
            )
            latest_sample = (
                await session.execute(
                    select(MetricSample)
                    .where(MetricSample.app_id == target_incident.app_id)
                    .order_by(desc(MetricSample.timestamp))
                    .limit(1)
                )
            ).scalar_one_or_none()
        elif apps:
            # Prefer an unhealthy app if one exists
            target_app = next((a for a in apps if a.status in {"DOWN", "DEGRADED"}), apps[0])
            latest_sample = (
                await session.execute(
                    select(MetricSample)
                    .where(MetricSample.app_id == target_app.id)
                    .order_by(desc(MetricSample.timestamp))
                    .limit(1)
                )
            ).scalar_one_or_none()

        fault_type = self._infer_topic(
            message, target_incident.fault_type if target_incident else None
        )
        suggestions = list(PLAYBOOK_SUGGESTIONS.get(fault_type, PLAYBOOK_SUGGESTIONS["crash"]))
        exact_error = self._build_exact_error(
            target_app, target_incident, latest_sample, failed_actions
        )

        telemetry_summary = ""
        if latest_sample is not None:
            telemetry_summary = (
                f"HTTP {latest_sample.status_code}, latency={latest_sample.response_time_ms}ms, "
                f"CPU={latest_sample.cpu_percent}%, Memory={latest_sample.memory_percent}%, "
                f"ErrorRate={round(latest_sample.error_rate * 100, 1)}%, "
                f"DB={'connected' if latest_sample.db_connected else 'disconnected'}"
            )

        openai_key = (getattr(cfg, "openai_api_key", "") or "").strip()
        openai_model = (getattr(cfg, "openai_model", "gpt-4o-mini") or "gpt-4o-mini").strip()
        gemini_key = (cfg.gemini_api_key or "").strip()
        if not openai_key and gemini_key.startswith("sk-"):
            openai_key = gemini_key
            gemini_key = ""

        powered_by = "builtin-advisor"
        reply_text: str | None = None

        if openai_key:
            reply_text = await self._call_openai(
                api_key=openai_key,
                model=openai_model,
                user_message=message,
                exact_error=exact_error,
                fault_type=fault_type,
                telemetry_summary=telemetry_summary,
            )
            if reply_text:
                powered_by = f"openai:{openai_model}"

        if not reply_text and gemini_key:
            reply_text = await self._call_gemini(
                api_key=gemini_key,
                model=cfg.gemini_model,
                user_message=message,
                exact_error=exact_error,
                fault_type=fault_type,
                telemetry_summary=telemetry_summary,
            )
            if reply_text:
                powered_by = f"gemini:{cfg.gemini_model}"

        if not reply_text:
            if exact_error:
                intro = (
                    f"Here is what happened on `{exact_error['app_name']}`: "
                    f"our agent detected `{exact_error['fault_type']}` ({exact_error['error_summary']})."
                )
            elif apps:
                intro = f"All {len(apps)} monitored app(s) look healthy right now. Here is guidance for `{fault_type}`:"
            else:
                intro = f"Here is friendly troubleshooting guidance for `{fault_type}`:"

            reply_text = (
                f"{intro}\n\n"
                "Recommended Steps to Fix:\n"
                + "\n".join(f"{idx}. {step}" for idx, step in enumerate(suggestions, start=1))
            )

        return {
            "fault_category": fault_type,
            "incident_id": target_incident.id if target_incident else None,
            "incident_status": target_incident.status if target_incident else None,
            "escalated_count": len(escalated_incidents),
            "powered_by": powered_by,
            "gemini_configured": bool(gemini_key),
            "openai_configured": bool(openai_key),
            "ai_configured": bool(openai_key or gemini_key),
            "ai_provider": "openai" if openai_key else ("gemini" if gemini_key else "local"),
            "exact_error": exact_error,
            "reply": reply_text,
            "suggestions": suggestions,
        }
