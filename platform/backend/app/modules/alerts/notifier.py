"""Alert notification dispatcher for SMTP email, Slack webhooks, and Telegram."""

from __future__ import annotations

import logging
from email.message import EmailMessage
from typing import Any

import aiosmtplib
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.modules.knowledge.models import AlertSettings, NotificationRecord, UserAlertPreference

logger = logging.getLogger("selfheal.alerts.notifier")


async def ensure_alert_settings(session: AsyncSession, settings: Settings | None = None) -> AlertSettings:
    """Return existing AlertSettings row or initialize one from environment defaults."""
    cfg = settings or get_settings()
    row = (await session.execute(select(AlertSettings).limit(1))).scalar_one_or_none()
    if row is not None:
        return row

    row = AlertSettings(
        email_enabled=True,
        slack_enabled=True,
        telegram_enabled=True,
        notify_on_detect=True,
        notify_on_resolve=True,
        notify_on_escalate=True,
        admin_email=cfg.alert_admin_email,
        slack_webhook_url=cfg.slack_webhook_url,
        telegram_chat_id=cfg.telegram_chat_id,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


class NotificationService:
    """Dispatches incident notifications over SMTP email, Slack, and Telegram."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    @staticmethod
    def format_message(event_type: str, payload: dict[str, Any]) -> tuple[str, str]:
        """Build (subject, body) text for an incident lifecycle event."""
        app_name = payload.get("app_name", "unknown-app")
        fault_type = payload.get("fault_type", "unknown")
        inc_id = payload.get("incident_id", "-")

        if event_type == "fault_detected":
            subject = f"[ALERT] Fault detected on {app_name}: {fault_type}"
            body = (
                f"Incident #{inc_id} detected on {app_name}\n"
                f"Fault Type: {fault_type} (confidence={payload.get('confidence')})\n"
                f"Severity: {payload.get('severity')}\n"
                f"Summary: {payload.get('summary', '')}"
            )
        elif event_type == "incident_resolved":
            subject = f"[RESOLVED] {app_name} recovered ({fault_type})"
            body = (
                f"Incident #{inc_id} RESOLVED on {app_name}\n"
                f"Fault Type: {fault_type}\n"
                f"Action Taken: {payload.get('action')}\n"
                f"MTTR: {payload.get('mttr_seconds')}s"
            )
        elif event_type == "incident_escalated":
            subject = f"[ESCALATION] Manual intervention required for {app_name}"
            body = (
                f"Incident #{inc_id} ESCALATED on {app_name}\n"
                f"Fault Type: {fault_type}\n"
                f"Automatic recovery failed after {payload.get('attempts')} attempt(s)."
            )
        else:
            subject = f"[Self-Healing Platform] {event_type}"
            body = payload.get("message", f"Test notification ({event_type}) for {app_name}")

        return subject, body

    async def _send_email(self, recipient: str, subject: str, body: str) -> tuple[str, str | None]:
        """Send an email via SMTP if configured, otherwise return SKIPPED."""
        if not self.settings.smtp_host or not recipient:
            return "SKIPPED", "SMTP host or recipient not configured"
        if self.settings.smtp_host.endswith(".amazonaws.com") and (
            not self.settings.smtp_username or not self.settings.smtp_password
        ):
            return "SKIPPED", "AWS SES SMTP credentials (SMTP_USERNAME/SMTP_PASSWORD) not configured"
        from_addr = self.settings.smtp_from_email
        if (not from_addr or from_addr.endswith(".local")) and "@" in (self.settings.smtp_username or ""):
            from_addr = self.settings.smtp_username
        msg = EmailMessage()
        msg["From"] = from_addr
        msg["To"] = recipient
        msg["Subject"] = subject
        msg.set_content(body)
        use_implicit_tls = int(self.settings.smtp_port) == 465
        try:
            await aiosmtplib.send(
                msg,
                hostname=self.settings.smtp_host,
                port=self.settings.smtp_port,
                username=self.settings.smtp_username or None,
                password=self.settings.smtp_password or None,
                use_tls=use_implicit_tls,
                start_tls=False if use_implicit_tls else bool(self.settings.smtp_username),
            )
            return "SENT", None
        except Exception as exc:  # noqa: BLE001
            return "FAILED", str(exc)

    async def _send_slack(self, webhook_url: str, subject: str, body: str) -> tuple[str, str | None]:
        """Post an alert message to a Slack incoming webhook."""
        if not webhook_url:
            return "SKIPPED", "Slack webhook URL not configured"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(webhook_url, json={"text": f"*{subject}*\n{body}"})
                if 200 <= resp.status_code < 300:
                    return "SENT", None
                return "FAILED", f"HTTP {resp.status_code}: {resp.text}"
        except Exception as exc:  # noqa: BLE001
            return "FAILED", str(exc)

    async def _send_telegram(self, chat_id: str, subject: str, body: str) -> tuple[str, str | None]:
        """Send a message via Telegram Bot API."""
        token = self.settings.telegram_bot_token
        if not token or not chat_id:
            return "SKIPPED", "Telegram bot token or chat_id not configured"
        url = f"https://api.telegram.org/bot{token}/sendMessage"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(url, json={"chat_id": chat_id, "text": f"{subject}\n\n{body}"})
                if 200 <= resp.status_code < 300:
                    return "SENT", None
                return "FAILED", f"HTTP {resp.status_code}: {resp.text}"
        except Exception as exc:  # noqa: BLE001
            return "FAILED", str(exc)

    async def dispatch_event(
        self,
        session: AsyncSession,
        event_type: str,
        payload: dict[str, Any],
    ) -> list[NotificationRecord]:
        """Dispatch enabled alert channels for an incident lifecycle event and log records."""
        alert_cfg = await ensure_alert_settings(session, self.settings)
        if event_type == "fault_detected" and not alert_cfg.notify_on_detect:
            return []
        if event_type == "incident_resolved" and not alert_cfg.notify_on_resolve:
            return []
        if event_type == "incident_escalated" and not alert_cfg.notify_on_escalate:
            return []

        subject, body = self.format_message(event_type, payload)
        incident_id = payload.get("incident_id")
        records: list[NotificationRecord] = []

        if alert_cfg.email_enabled:
            recipient = alert_cfg.admin_email or self.settings.alert_admin_email
            status_val, err = await self._send_email(recipient, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="email",
                recipient=recipient,
                message=f"{subject}\n{body}",
                status=status_val,
                error=err,
            )
            session.add(rec)
            records.append(rec)

        if alert_cfg.slack_enabled:
            webhook = alert_cfg.slack_webhook_url or self.settings.slack_webhook_url
            status_val, err = await self._send_slack(webhook, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="slack",
                recipient="slack-webhook" if webhook else "",
                message=f"{subject}\n{body}",
                status=status_val,
                error=err,
            )
            session.add(rec)
            records.append(rec)

        if alert_cfg.telegram_enabled:
            chat_id = alert_cfg.telegram_chat_id or self.settings.telegram_chat_id
            status_val, err = await self._send_telegram(chat_id, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="telegram",
                recipient=chat_id,
                message=f"{subject}\n{body}",
                status=status_val,
                error=err,
            )
            session.add(rec)
            records.append(rec)

        await session.commit()
        for rec in records:
            await session.refresh(rec)

        owner_user_id = payload.get("owner_user_id")
        if owner_user_id is not None:
            user_pref = (
                await session.execute(
                    select(UserAlertPreference).where(UserAlertPreference.user_id == owner_user_id)
                )
            ).scalar_one_or_none()
            if user_pref is not None:
                await self.dispatch_user_channels(session, user_pref, event_type, subject, body, incident_id)

        return records

    async def dispatch_user_channels(
        self,
        session: AsyncSession,
        pref: UserAlertPreference,
        event_type: str,
        subject: str,
        body: str,
        incident_id: int | None = None,
    ) -> list[NotificationRecord]:
        """Dispatch alerts to a specific user's configured Email/Slack/Telegram channels."""
        user_records: list[NotificationRecord] = []
        if pref.email_enabled and pref.notify_email:
            st, err = await self._send_email(pref.notify_email, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="user_email",
                recipient=pref.notify_email,
                message=f"{subject}\n{body}",
                status=st,
                error=err,
            )
            session.add(rec)
            user_records.append(rec)

        if pref.slack_enabled and pref.slack_webhook_url:
            st, err = await self._send_slack(pref.slack_webhook_url, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="user_slack",
                recipient="user-slack-webhook",
                message=f"{subject}\n{body}",
                status=st,
                error=err,
            )
            session.add(rec)
            user_records.append(rec)

        if pref.telegram_enabled and pref.telegram_chat_id:
            st, err = await self._send_telegram(pref.telegram_chat_id, subject, body)
            rec = NotificationRecord(
                incident_id=incident_id,
                event_type=event_type,
                channel="user_telegram",
                recipient=pref.telegram_chat_id,
                message=f"{subject}\n{body}",
                status=st,
                error=err,
            )
            session.add(rec)
            user_records.append(rec)

        if user_records:
            await session.commit()
            for rec in user_records:
                await session.refresh(rec)
        return user_records
