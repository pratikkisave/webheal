"""Tests for Web URL Health Inspector and Premium Agent Intelligence modules."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.main as main_module
from app.core.config import Settings
from app.core.db import Base, get_db
from app.main import app, create_runtime
from app.modules.auth.service import seed_default_admin
from app.modules.knowledge.models import Application, Incident, MetricSample, RecoveryActionLog
from app.modules.recovery.policy import ensure_default_policies
from app.modules.url_probe.inspector import UrlHealthReport, WebUrlHealthInspector


@pytest_asyncio.fixture
async def api_client(monkeypatch: pytest.MonkeyPatch):
    """Provide isolated TestClient and session factory."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    monkeypatch.setattr(main_module, "engine", engine)
    monkeypatch.setattr(main_module, "AsyncSessionLocal", session_factory)

    async with session_factory() as session:
        await seed_default_admin(session)
        await ensure_default_policies(session)
        await session.commit()

    async def _override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    runtime = create_runtime()
    runtime.orchestrator.session_factory = session_factory
    app.state.runtime = runtime

    with TestClient(app) as client:
        yield client, session_factory

    app.dependency_overrides.clear()
    await engine.dispose()


def _admin_headers(client: TestClient) -> dict[str, str]:
    settings = Settings()
    resp = client.post(
        "/api/auth/login",
        json={"email": settings.default_admin_email, "password": settings.default_admin_password},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def test_url_validation_and_unreachable_probe(api_client) -> None:
    """Invalid schemes return 400 and unreachable localhost returns structured DOWN report."""
    client, _ = api_client
    headers = _admin_headers(client)

    with pytest.raises(ValueError):
        WebUrlHealthInspector.validate_url("ftp://invalid-scheme.local")

    resp = client.post("/api/probe/url", headers=headers, json={"url": "http://127.0.0.1:59999"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "DOWN"
    assert body["health_score"] < 50
    assert len(body["issues"]) >= 1

    # Admin sees logged URL check
    checks = client.get("/api/admin/url-checks", headers=headers)
    assert checks.status_code == 200
    assert len(checks.json()) == 1
    assert checks.json()[0]["input_url"] == "http://127.0.0.1:59999"


def test_onboard_url_checks_health_first_and_registers(api_client) -> None:
    """POST /api/apps/onboard-url probes health first, registers app, and collects sample."""
    client, _ = api_client
    headers = _admin_headers(client)

    fake_report = UrlHealthReport(
        input_url="https://demo.example.com",
        normalized_base_url="https://demo.example.com",
        discovered_health_url="https://demo.example.com/health",
        status="UP",
        health_score=100,
        http_status_code=200,
        response_time_ms=22.4,
        dns_time_ms=4.1,
        tls_valid=True,
        tls_days_remaining=75,
        tls_issuer="Let's Encrypt",
        db_connected=True,
        recommendations=["Service passed all pre-flight checks."],
        checked_at=datetime.now(timezone.utc),
    )

    with (
        patch("app.api.routes.url_inspector.inspect_url", new=AsyncMock(return_value=fake_report)),
        patch.object(
            app.state.runtime.monitoring,
            "_probe_http",
            new=AsyncMock(
                return_value={
                    "health_ok": True,
                    "status_code": 200,
                    "response_time_ms": 22.4,
                    "db_connected": True,
                    "error_rate": 0.0,
                    "extra_logs": [],
                    "raw_meta": {},
                }
            ),
        ),
    ):
        resp = client.post(
            "/api/apps/onboard-url",
            headers=headers,
            json={"name": "demo-web-app", "url": "https://demo.example.com", "container_name": "demo-web"},
        )
        assert resp.status_code == 201
        data = resp.json()
        assert data["application"]["health_url"] == "https://demo.example.com/health"
        assert data["preflight_report"]["health_score"] == 100
        assert data["initial_snapshot"]["health_ok"] is True


@pytest.mark.asyncio
async def test_premium_insights_postmortem_and_mode_toggle(api_client) -> None:
    """Premium insights predict rising-memory breach, generate postmortems, and toggle autonomy."""
    client, session_factory = api_client
    headers = _admin_headers(client)

    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        app_row = Application(
            name="predict-app",
            base_url="http://localhost:9001",
            health_url="http://localhost:9001/health",
            container_name="predict-app",
            status="UP",
        )
        session.add(app_row)
        await session.flush()

        # Steadily rising memory over 10 minutes: 40 -> 80% (+4%/min -> breach 90% in ~2.5 min)
        for idx in range(10):
            session.add(
                MetricSample(
                    app_id=app_row.id,
                    timestamp=now - timedelta(minutes=10 - idx),
                    health_ok=True,
                    status_code=200,
                    response_time_ms=25.0,
                    cpu_percent=20.0,
                    memory_percent=40.0 + idx * 4.2,
                    disk_percent=30.0,
                    error_rate=0.0,
                    db_connected=True,
                    container_status="running",
                )
            )

        inc = Incident(
            app_id=app_row.id,
            fault_type="memory_leak",
            severity="CRITICAL",
            status="RESOLVED",
            diagnosis_confidence=0.94,
            detected_at=now - timedelta(minutes=5),
            diagnosed_at=now - timedelta(minutes=4, seconds=58),
            resolved_at=now - timedelta(minutes=4, seconds=55),
            mttd_seconds=2.0,
            mttr_seconds=5.0,
            resolved_by_action="restart_service",
            auto_recovered=True,
        )
        session.add(inc)
        await session.flush()
        session.add(
            RecoveryActionLog(
                incident_id=inc.id,
                app_id=app_row.id,
                action_name="restart_service",
                attempt_number=1,
                dry_run=False,
                success=True,
                verified_healthy=True,
                details="Restarted container",
                executed_at=now - timedelta(minutes=4, seconds=57),
                verified_at=now - timedelta(minutes=4, seconds=55),
            )
        )
        await session.commit()
        inc_id = inc.id

    insights = client.get("/api/premium/insights", headers=headers)
    assert insights.status_code == 200
    app_insight = insights.json()["applications"][0]
    assert app_insight["trends"]["memory_eta_minutes"] is not None
    assert app_insight["risk_score"] >= 70
    assert len(app_insight["predictive_warnings"]) >= 1

    postmortem = client.get(f"/api/premium/postmortems/{inc_id}", headers=headers)
    assert postmortem.status_code == 200
    assert "Postmortem: Incident" in postmortem.json()["markdown"]
    assert "restart_service" in postmortem.json()["markdown"]

    mode = client.put("/api/orchestrator/mode", headers=headers, json={"dry_run_mode": True})
    assert mode.status_code == 200
    assert mode.json()["dry_run_mode"] is True
    client.put("/api/orchestrator/mode", headers=headers, json={"dry_run_mode": False})


def test_user_plans_and_subscription_upgrade(api_client) -> None:
    """Registered users start on 'free' plan and can upgrade via /api/plans/subscribe."""
    client, _ = api_client
    plans = client.get("/api/plans")
    assert plans.status_code == 200
    assert [p["id"] for p in plans.json()] == ["free", "pro", "enterprise"]

    reg = client.post(
        "/api/auth/register",
        json={"email": "customer@example.com", "password": "user_pass_123", "full_name": "Customer"},
    )
    assert reg.status_code == 201
    assert reg.json()["plan"] == "free"

    login = client.post(
        "/api/auth/login",
        json={"email": "customer@example.com", "password": "user_pass_123"},
    )
    assert login.status_code == 200
    assert login.json()["plan"] == "free"
    user_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    sub = client.post(
        "/api/plans/subscribe",
        headers=user_headers,
        json={"plan_id": "pro", "billing_cycle": "monthly"},
    )
    assert sub.status_code == 200
    assert sub.json()["plan"] == "pro"
    assert client.get("/api/auth/me", headers=user_headers).json()["plan"] == "pro"


def test_paid_user_24x7_monitoring_and_admin_users_history(api_client) -> None:
    """Free users cannot add 24/7 apps; Pro users can; Admin sees plan counts & history."""
    client, _ = api_client

    # Register free user
    client.post(
        "/api/auth/register",
        json={"email": "paid@example.com", "password": "user_pass_123", "full_name": "Paid User"},
    )
    user_login = client.post(
        "/api/auth/login",
        json={"email": "paid@example.com", "password": "user_pass_123", "portal": "user"},
    )
    user_headers = {"Authorization": f"Bearer {user_login.json()['access_token']}"}

    # Free user blocked from 24/7 continuous monitoring
    blocked = client.post(
        "/api/user/apps",
        headers=user_headers,
        json={"name": "my-site", "url": "https://demo.example.com"},
    )
    assert blocked.status_code == 403

    # Upgrade to Pro
    up = client.post(
        "/api/plans/subscribe",
        headers=user_headers,
        json={"plan_id": "pro", "billing_cycle": "monthly"},
    )
    assert up.status_code == 200

    fake_report = UrlHealthReport(
        input_url="https://demo.example.com",
        normalized_base_url="https://demo.example.com",
        discovered_health_url="https://demo.example.com/health",
        status="UP",
        health_score=100,
        http_status_code=200,
        response_time_ms=18.5,
        dns_time_ms=2.0,
        db_connected=True,
        checked_at=datetime.now(timezone.utc),
    )

    with (
        patch("app.api.routes.url_inspector.inspect_url", new=AsyncMock(return_value=fake_report)),
        patch.object(
            app.state.runtime.monitoring,
            "_probe_http",
            new=AsyncMock(
                return_value={
                    "health_ok": True,
                    "status_code": 200,
                    "response_time_ms": 18.5,
                    "db_connected": True,
                    "error_rate": 0.0,
                    "extra_logs": [],
                    "raw_meta": {},
                }
            ),
        ),
    ):
        created = client.post(
            "/api/user/apps",
            headers=user_headers,
            json={"name": "my-site", "url": "https://demo.example.com"},
        )
        assert created.status_code == 201
        app_id = created.json()["application"]["id"]

    assert len(client.get("/api/user/apps", headers=user_headers).json()) == 1
    assert len(client.get(f"/api/user/apps/{app_id}/metrics", headers=user_headers).json()) == 1
    assert client.get("/api/user/incidents", headers=user_headers).status_code == 200

    # Admin inspects all users by plan & subscription history
    admin_headers = _admin_headers(client)
    admin_data = client.get("/api/admin/users", headers=admin_headers)
    assert admin_data.status_code == 200
    payload = admin_data.json()
    assert payload["summary"]["pro_users"] == 1
    assert payload["summary"]["paid_subscribers"] == 1
    assert payload["summary"]["estimated_mrr_usd"] == 29.0
    assert payload["summary"]["user_monitored_apps"] == 1
    assert len(payload["subscription_history"]) == 1
    assert payload["subscription_history"][0]["plan_id"] == "pro"

    # Viewer cannot access admin users analytics
    assert client.get("/api/admin/users", headers=user_headers).status_code == 403


@pytest.mark.asyncio
async def test_multi_user_isolation_and_advisor_chatbot(api_client) -> None:
    """Multiple users monitor independently and AI Advisor diagnoses escalated faults."""
    client, session_factory = api_client

    # Register two separate users
    for idx, email in enumerate(["u1@example.com", "u2@example.com"], start=1):
        assert (
            client.post(
                "/api/auth/register",
                json={"email": email, "password": "user_pass_123", "full_name": f"User {idx}"},
            ).status_code
            == 201
        )

    h1 = {
        "Authorization": f"Bearer {client.post('/api/auth/login', json={'email': 'u1@example.com', 'password': 'user_pass_123', 'portal': 'user'}).json()['access_token']}"
    }
    h2 = {
        "Authorization": f"Bearer {client.post('/api/auth/login', json={'email': 'u2@example.com', 'password': 'user_pass_123', 'portal': 'user'}).json()['access_token']}"
    }

    # Both upgrade to Pro
    assert client.post("/api/plans/subscribe", headers=h1, json={"plan_id": "pro"}).status_code == 200
    assert client.post("/api/plans/subscribe", headers=h2, json={"plan_id": "pro"}).status_code == 200

    fake_report = UrlHealthReport(
        input_url="https://shop.example.com",
        normalized_base_url="https://shop.example.com",
        discovered_health_url="https://shop.example.com/health",
        status="UP",
        health_score=100,
        http_status_code=200,
        response_time_ms=15.0,
        dns_time_ms=2.0,
        db_connected=True,
        checked_at=datetime.now(timezone.utc),
    )

    with (
        patch("app.api.routes.url_inspector.inspect_url", new=AsyncMock(return_value=fake_report)),
        patch.object(
            app.state.runtime.monitoring,
            "_probe_http",
            new=AsyncMock(
                return_value={
                    "health_ok": True,
                    "status_code": 200,
                    "response_time_ms": 15.0,
                    "db_connected": True,
                    "error_rate": 0.0,
                    "extra_logs": [],
                    "raw_meta": {},
                }
            ),
        ),
    ):
        r1 = client.post("/api/user/apps", headers=h1, json={"name": "storefront", "url": "https://shop.example.com"})
        r2 = client.post("/api/user/apps", headers=h2, json={"name": "storefront", "url": "https://shop.example.com"})
        assert r1.status_code == 201 and r2.status_code == 201
        app1_id = r1.json()["application"]["id"]

    # Each user only sees their own app
    assert len(client.get("/api/user/apps", headers=h1).json()) == 1
    assert len(client.get("/api/user/apps", headers=h2).json()) == 1

    # Seed an ESCALATED db_failure incident + failing telemetry logs for User 1's app
    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        session.add(
            MetricSample(
                app_id=app1_id,
                timestamp=now,
                health_ok=False,
                status_code=503,
                response_time_ms=42.0,
                cpu_percent=12.0,
                memory_percent=40.0,
                disk_percent=30.0,
                error_rate=0.0,
                db_connected=False,
                container_status="running",
                recent_logs="ERROR: PostgreSQL connection refused on port 5432",
                raw_meta={"health_payload": {"reason": "database_disconnected"}},
            )
        )
        inc = Incident(
            app_id=app1_id,
            fault_type="db_failure",
            severity="CRITICAL",
            status="ESCALATED",
            diagnosis_confidence=0.95,
            detected_at=now,
            diagnosed_at=now,
        )
        session.add(inc)
        await session.flush()
        session.add(
            RecoveryActionLog(
                incident_id=inc.id,
                app_id=app1_id,
                action_name="reconnect_db",
                attempt_number=1,
                dry_run=False,
                success=False,
                verified_healthy=False,
                details="PostgreSQL connection refused on port 5432",
                executed_at=now,
            )
        )
        await session.commit()
        inc_id = inc.id

    # User 1 asks AI Advisor -> gets exact_error + DB advice
    chat1 = client.post(
        "/api/advisor/chat",
        headers=h1,
        json={"message": "Why wasn't my strong error fixed automatically?", "incident_id": inc_id},
    )
    assert chat1.status_code == 200
    c1_json = chat1.json()
    assert c1_json["fault_category"] == "db_failure"
    assert c1_json["incident_status"] == "ESCALATED"
    assert c1_json["exact_error"]["http_status_code"] == 503
    assert "database_disconnected" in c1_json["exact_error"]["error_summary"]
    assert len(c1_json["exact_error"]["log_lines"]) >= 1
    assert len(c1_json["suggestions"]) >= 3

    # Admin configures Gemini API key -> advisor invokes Gemini API
    admin_headers = _admin_headers(client)
    ai_cfg = client.put(
        "/api/admin/ai-settings",
        headers=admin_headers,
        json={"gemini_api_key": "fake-test-gemini-key", "gemini_model": "gemini-2.5-flash"},
    )
    assert ai_cfg.status_code == 200
    assert ai_cfg.json()["gemini_configured"] is True

    with patch(
        "app.modules.advisor.chatbot.TroubleshootingAdvisor._call_gemini",
        new=AsyncMock(return_value="Gemini Summary: PostgreSQL refused connections on 5432."),
    ):
        gemini_chat = client.post(
            "/api/advisor/chat",
            headers=h1,
            json={"message": "Show exact error", "incident_id": inc_id},
        )
        assert gemini_chat.status_code == 200
        assert gemini_chat.json()["powered_by"] == "gemini:gemini-2.5-flash"
        assert "Gemini Summary" in gemini_chat.json()["reply"]

    client.put(
        "/api/admin/ai-settings",
        headers=admin_headers,
        json={"gemini_api_key": "", "gemini_model": "gemini-2.5-flash"},
    )

    # Admin configures OpenAI API key -> /api/advisor/status + advisor invokes OpenAI Chat Completions
    openai_cfg = client.put(
        "/api/admin/ai-settings",
        headers=admin_headers,
        json={"openai_api_key": "sk-proj-fake-test-openai-key", "openai_model": "gpt-4o-mini"},
    )
    assert openai_cfg.status_code == 200
    assert openai_cfg.json()["openai_configured"] is True
    assert openai_cfg.json()["ai_provider"] == "openai"

    adv_status = client.get("/api/advisor/status", headers=h1)
    assert adv_status.status_code == 200
    assert adv_status.json()["openai_configured"] is True
    assert adv_status.json()["ai_provider"] == "openai"

    with patch(
        "app.modules.advisor.chatbot.TroubleshootingAdvisor._call_openai",
        new=AsyncMock(return_value="OpenAI Summary: Restart PostgreSQL and check port 5432."),
    ):
        openai_chat = client.post(
            "/api/advisor/chat",
            headers=h1,
            json={"message": "Show exact error", "incident_id": inc_id},
        )
        assert openai_chat.status_code == 200
        assert openai_chat.json()["powered_by"] == "openai:gpt-4o-mini"
        assert "OpenAI Summary" in openai_chat.json()["reply"]

    client.put(
        "/api/admin/ai-settings",
        headers=admin_headers,
        json={"openai_api_key": "", "openai_model": "gpt-4o-mini"},
    )

    # User 2 does NOT receive User 1's incident context
    chat2 = client.post(
        "/api/advisor/chat",
        headers=h2,
        json={"message": "Analyze my errors", "incident_id": inc_id},
    )
    assert chat2.status_code == 200
    assert chat2.json()["incident_id"] is None

    # Feature 1: User's own URL check history
    assert client.post("/api/probe/url", headers=h1, json={"url": "http://127.0.0.1:59999"}).status_code == 200
    u1_checks = client.get("/api/user/url-checks", headers=h1)
    assert u1_checks.status_code == 200 and len(u1_checks.json()) == 1
    assert len(client.get("/api/user/url-checks", headers=h2).json()) == 0

    # Feature 2: User personal alert channels & test alert
    put_alerts = client.put(
        "/api/user/alerts/settings",
        headers=h1,
        json={
            "email_enabled": True,
            "slack_enabled": True,
            "telegram_enabled": False,
            "notify_email": "u1@example.com",
            "slack_webhook_url": "https://hooks.slack.test/user1",
            "telegram_chat_id": "",
        },
    )
    assert put_alerts.status_code == 200
    with patch.object(
        app.state.runtime.notifier, "_send_slack", new=AsyncMock(return_value=("SENT", None))
    ):
        test_u_alert = client.post("/api/user/alerts/test", headers=h1)
        assert test_u_alert.status_code == 200
        ch = {d["channel"]: d["status"] for d in test_u_alert.json()["dispatched"]}
        assert ch["user_slack"] == "SENT"

    # Feature 3: User SLA report & user-scoped postmortem
    sla = client.get("/api/user/reports/summary", headers=h1)
    assert sla.status_code == 200 and sla.json()["total_incidents"] == 1
    pm = client.get(f"/api/user/postmortems/{inc_id}", headers=h1)
    assert pm.status_code == 200 and "Postmortem: Incident" in pm.json()["markdown"]
    assert client.get(f"/api/user/postmortems/{inc_id}", headers=h2).status_code == 403

    # Feature 4 & 5: App settings (interval, maintenance mode, webhook) & Public Status + SVG badge
    patch_app = client.patch(
        f"/api/user/apps/{app1_id}/settings",
        headers=h1,
        json={
            "check_interval_seconds": 30,
            "maintenance_mode": True,
            "recovery_webhook_url": "https://hooks.example.com/restart",
            "expected_status_code": 200,
        },
    )
    assert patch_app.status_code == 200
    slug = patch_app.json()["public_slug"]
    assert slug
    pub_status = client.get(f"/api/public/status/{slug}")
    assert pub_status.status_code == 200
    assert pub_status.json()["status"] == "MAINTENANCE"
    badge = client.get(f"/api/public/badge/{slug}.svg")
    assert badge.status_code == 200 and "MAINT" in badge.text

    # Feature 6: User billing history
    bill = client.get("/api/user/billing", headers=h1)
    assert bill.status_code == 200
    assert bill.json()["current_plan"] == "pro"
    assert len(bill.json()["history"]) == 1

    # Feature 7: OTP-authenticated web app deletion
    # Deletion without OTP must be blocked
    assert client.delete(f"/api/user/apps/{app1_id}", headers=h1).status_code == 400
    # Another user cannot request OTP for app1
    assert client.post(f"/api/user/apps/{app1_id}/delete-otp", headers=h2).status_code == 404
    # Request OTP for owned app
    otp_req = client.post(f"/api/user/apps/{app1_id}/delete-otp", headers=h1)
    assert otp_req.status_code == 200
    otp_data = otp_req.json()
    assert otp_data["status"] == "otp_sent"
    otp_code = otp_data["dev_otp_preview"]
    assert len(otp_code) == 6
    # Wrong OTP fails
    assert client.delete(f"/api/user/apps/{app1_id}?otp=000000", headers=h1).status_code == 400
    # Valid OTP deletes app cleanly
    del_ok = client.delete(f"/api/user/apps/{app1_id}?otp={otp_code}", headers=h1)
    assert del_ok.status_code == 200
    assert del_ok.json()["status"] == "deleted"
    assert client.get("/api/user/apps", headers=h1).json() == []

    # When SMTP is configured and succeeds, OTP is delivered by email and not exposed in dev preview
    r_again = client.post("/api/user/apps", headers=h1, json={"name": "smtp-app", "url": "https://shop.example.com"})
    assert r_again.status_code == 201
    smtp_app_id = r_again.json()["application"]["id"]
    sent_messages = []

    async def fake_smtp_send(msg, **_kwargs):
        sent_messages.append((msg["To"], msg["Subject"], msg.get_content()))

    app_runtime = client.app.state.runtime
    orig_host = app_runtime.notifier.settings.smtp_host
    orig_user = app_runtime.notifier.settings.smtp_username
    app_runtime.notifier.settings.smtp_host = "smtp.gmail.com"
    app_runtime.notifier.settings.smtp_username = "alerts@gmail.com"
    try:
        with patch("app.modules.alerts.notifier.aiosmtplib.send", side_effect=fake_smtp_send):
            email_otp = client.post(f"/api/user/apps/{smtp_app_id}/delete-otp", headers=h1)
        assert email_otp.status_code == 200
        body_json = email_otp.json()
        assert body_json["delivery"] == "email"
        assert "dev_otp_preview" not in body_json
        assert len(sent_messages) == 1
        assert sent_messages[0][0] == "u1@example.com"
        import re as _re
        match = _re.search(r"OTP:\s*(\d{6})", sent_messages[0][2])
        assert match is not None
        assert client.delete(f"/api/user/apps/{smtp_app_id}?otp={match.group(1)}", headers=h1).status_code == 200
    finally:
        app_runtime.notifier.settings.smtp_host = orig_host
        app_runtime.notifier.settings.smtp_username = orig_user

    # AWS SES SMTP endpoint skips cleanly until SMTP credentials are provided, then sends via verified From address
    orig_pass = app_runtime.notifier.settings.smtp_password
    orig_from = app_runtime.notifier.settings.smtp_from_email
    try:
        app_runtime.notifier.settings.smtp_host = "email-smtp.ap-southeast-2.amazonaws.com"
        app_runtime.notifier.settings.smtp_username = ""
        app_runtime.notifier.settings.smtp_password = ""
        app_runtime.notifier.settings.smtp_from_email = "pratikkisave@gmail.com"
        skip_status, skip_reason = asyncio.run(
            app_runtime.notifier._send_email("u1@example.com", "SES Test", "Hello")
        )
        assert skip_status == "SKIPPED"
        assert "SMTP_USERNAME" in (skip_reason or "")

        app_runtime.notifier.settings.smtp_username = "AKIA_TEST_SMTP_USER"
        app_runtime.notifier.settings.smtp_password = "test_smtp_password"
        captured_from = []

        async def fake_ses_send(msg, **_kwargs):
            captured_from.append(msg["From"])

        with patch("app.modules.alerts.notifier.aiosmtplib.send", side_effect=fake_ses_send):
            ses_status, ses_err = asyncio.run(
                app_runtime.notifier._send_email("u1@example.com", "SES Test", "Hello")
            )
        assert ses_status == "SENT"
        assert ses_err is None
        assert captured_from == ["pratikkisave@gmail.com"]
    finally:
        app_runtime.notifier.settings.smtp_host = orig_host
        app_runtime.notifier.settings.smtp_username = orig_user
        app_runtime.notifier.settings.smtp_password = orig_pass
        app_runtime.notifier.settings.smtp_from_email = orig_from


def test_public_probe_and_public_overview_without_auth(api_client) -> None:
    """HEALX AI public landing routes work without login while keeping private endpoints protected."""
    client, _ = api_client
    fake_report = UrlHealthReport(
        input_url="https://healx.example.com",
        normalized_base_url="https://healx.example.com",
        discovered_health_url="https://healx.example.com/health",
        status="UP",
        health_score=100,
        http_status_code=200,
        response_time_ms=11.0,
        dns_time_ms=1.5,
        db_connected=True,
        checked_at=datetime.now(timezone.utc),
    )
    with patch("app.api.routes.url_inspector.inspect_url", new=AsyncMock(return_value=fake_report)):
        probe_resp = client.post("/api/public/probe", json={"url": "https://healx.example.com"})
    assert probe_resp.status_code == 200
    assert probe_resp.json()["status"] == "UP"

    ov = client.get("/api/public/overview")
    assert ov.status_code == 200
    ov_data = ov.json()
    assert "summary" in ov_data and "apps" in ov_data and "metrics" in ov_data
