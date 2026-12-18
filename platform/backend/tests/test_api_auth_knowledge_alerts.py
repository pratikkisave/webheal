"""Phase 4 tests: JWT auth, RBAC, REST API, Knowledge analytics, notifications, and WebSocket."""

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
from app.modules.alerts.notifier import NotificationService
from app.modules.auth.service import seed_default_admin
from app.modules.knowledge.models import Application, Incident, MetricSample, RecoveryActionLog
from app.modules.recovery.policy import ensure_default_policies


@pytest_asyncio.fixture
async def api_client(monkeypatch: pytest.MonkeyPatch):
    """Provide a TestClient backed by an isolated in-memory SQLite database."""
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
    # Ensure runtime uses isolated session_factory for orchestrator/notifications
    runtime = create_runtime()
    runtime.orchestrator.session_factory = session_factory
    app.state.runtime = runtime

    with TestClient(app) as client:
        yield client, session_factory

    app.dependency_overrides.clear()
    await engine.dispose()


def _login(client: TestClient, email: str, password: str) -> str:
    """Authenticate and return JWT bearer token."""
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def test_auth_and_rbac_enforcement(api_client) -> None:
    """Admin can mutate configuration; viewer has read-only access."""
    client, _ = api_client
    settings = Settings()

    # Unauthenticated request rejected
    assert client.get("/api/apps").status_code == 401

    # Admin login
    admin_token = _login(client, settings.default_admin_email, settings.default_admin_password)
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    me = client.get("/api/auth/me", headers=admin_headers)
    assert me.status_code == 200
    assert me.json()["role"] == "admin"

    # Register viewer
    reg = client.post(
        "/api/auth/register",
        json={"email": "viewer@selfheal.local", "password": "viewer_pass_123", "full_name": "Viewer"},
    )
    assert reg.status_code == 201
    assert reg.json()["role"] == "viewer"

    viewer_token = _login(client, "viewer@selfheal.local", "viewer_pass_123")
    viewer_headers = {"Authorization": f"Bearer {viewer_token}"}

    # Strict portal isolation: viewer cannot log into admin portal; admin cannot log into user portal
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "viewer@selfheal.local", "password": "viewer_pass_123", "portal": "admin"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/auth/login",
            json={
                "email": settings.default_admin_email,
                "password": settings.default_admin_password,
                "portal": "user",
            },
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "viewer@selfheal.local", "password": "viewer_pass_123", "portal": "user"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/auth/login",
            json={
                "email": settings.default_admin_email,
                "password": settings.default_admin_password,
                "portal": "admin",
            },
        ).status_code
        == 200
    )

    # Google Sign-In: provider discovery + verified id_token + admin block
    prov = client.get("/api/auth/providers")
    assert prov.status_code == 200
    assert "google_enabled" in prov.json()

    with patch(
        "app.api.routes._verify_google_id_token",
        new=AsyncMock(
            return_value={
                "email": "googleuser@gmail.com",
                "email_verified": "true",
                "name": "Google User",
            }
        ),
    ):
        g_resp = client.post("/api/auth/google", json={"id_token": "fake-id-token"})
        assert g_resp.status_code == 200
        assert g_resp.json()["role"] == "viewer"
        assert g_resp.json()["email"] == "googleuser@gmail.com"
        g_token = g_resp.json()["access_token"]
        me_g = client.get("/api/auth/me", headers={"Authorization": f"Bearer {g_token}"})
        assert me_g.status_code == 200 and me_g.json()["auth_provider"] == "google"

    # Google Sign-In via OAuth2 access_token (select_account popup flow)
    with patch(
        "app.api.routes._verify_google_access_token",
        new=AsyncMock(
            return_value={
                "email": "popupuser@gmail.com",
                "email_verified": True,
                "name": "Popup Google User",
            }
        ),
    ):
        a_resp = client.post("/api/auth/google", json={"access_token": "fake-access-token"})
        assert a_resp.status_code == 200
        assert a_resp.json()["role"] == "viewer"
        assert a_resp.json()["email"] == "popupuser@gmail.com"

    # Admin email cannot use Google User Portal endpoint to bypass password
    with patch(
        "app.api.routes._verify_google_id_token",
        new=AsyncMock(
            return_value={
                "email": settings.default_admin_email,
                "email_verified": "true",
                "name": "Admin",
            }
        ),
    ):
        assert client.post("/api/auth/google", json={"id_token": "admin-id-token"}).status_code == 403

    # Viewer can read endpoints
    assert client.get("/api/apps", headers=viewer_headers).status_code == 200
    assert client.get("/api/policies", headers=viewer_headers).status_code == 200
    assert client.get("/api/reports/summary", headers=viewer_headers).status_code == 200

    # Viewer blocked from admin mutations
    create_resp = client.post(
        "/api/apps",
        headers=viewer_headers,
        json={
            "name": "blocked-app",
            "base_url": "http://localhost:9000",
            "health_url": "http://localhost:9000/health",
            "container_name": "blocked",
        },
    )
    assert create_resp.status_code == 403
    assert client.post("/api/alerts/test", headers=viewer_headers).status_code == 403

    # User panel routes work without authentication, while admin endpoints still require auth
    assert client.get("/api/user/profile").status_code == 200
    assert client.get("/api/user/apps").status_code == 200
    assert client.get("/api/advisor/status").status_code == 200
    assert client.get("/api/admin/users").status_code == 401
    assert client.get("/api/admin/url-checks").status_code == 401

    # User profile update & password change in Settings module
    prof = client.patch("/api/user/profile", headers=viewer_headers, json={"full_name": "Updated Viewer"})
    assert prof.status_code == 200
    assert prof.json()["full_name"] == "Updated Viewer"

    assert (
        client.post(
            "/api/user/change-password",
            headers=viewer_headers,
            json={"current_password": "wrong_password", "new_password": "new_viewer_pass_456"},
        ).status_code
        == 400
    )
    pwd_ok = client.post(
        "/api/user/change-password",
        headers=viewer_headers,
        json={"current_password": "viewer_pass_123", "new_password": "new_viewer_pass_456"},
    )
    assert pwd_ok.status_code == 200 and pwd_ok.json()["status"] == "password_updated"
    assert _login(client, "viewer@selfheal.local", "new_viewer_pass_456")


@pytest.mark.asyncio
async def test_knowledge_analytics_incidents_rules_and_policies(api_client) -> None:
    """REST endpoints return accurate incident timeline, rules/policies CRUD, and SLA reports."""
    client, session_factory = api_client
    settings = Settings()
    admin_token = _login(client, settings.default_admin_email, settings.default_admin_password)
    headers = {"Authorization": f"Bearer {admin_token}"}

    # Create application via API
    app_resp = client.post(
        "/api/apps",
        headers=headers,
        json={
            "name": "target-primary",
            "base_url": "http://127.0.0.1:18001",
            "health_url": "http://127.0.0.1:18001/health",
            "container_name": "target-app-primary",
        },
    )
    assert app_resp.status_code == 201
    app_id = app_resp.json()["id"]

    # Seed metrics + resolved incident in DB
    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        for i in range(4):
            session.add(
                MetricSample(
                    app_id=app_id,
                    timestamp=now - timedelta(seconds=(4 - i) * 5),
                    health_ok=(i != 1),
                    status_code=200 if i != 1 else 503,
                    response_time_ms=25.0,
                    cpu_percent=20.0,
                    memory_percent=40.0,
                    disk_percent=30.0,
                    error_rate=0.0,
                    db_connected=(i != 1),
                    container_status="running",
                )
            )
        inc = Incident(
            app_id=app_id,
            fault_type="db_failure",
            severity="CRITICAL",
            status="RESOLVED",
            diagnosis_confidence=0.96,
            diagnosis_evidence={"db_connected": False},
            detection_evidence={"faults": [{"fault_type": "database_disconnected"}]},
            detected_at=now - timedelta(seconds=10),
            diagnosed_at=now - timedelta(seconds=9),
            resolved_at=now - timedelta(seconds=4),
            mttd_seconds=1.0,
            mttr_seconds=6.0,
            resolved_by_action="reconnect_db",
            auto_recovered=True,
        )
        session.add(inc)
        await session.flush()
        session.add(
            RecoveryActionLog(
                incident_id=inc.id,
                app_id=app_id,
                action_name="reconnect_db",
                attempt_number=1,
                dry_run=False,
                success=True,
                verified_healthy=True,
                details="Reconnected DB",
                executed_at=now - timedelta(seconds=8),
                verified_at=now - timedelta(seconds=4),
            )
        )
        await session.commit()
        inc_id = inc.id

    # Check incident list + timeline detail
    inc_list = client.get("/api/incidents?status=RESOLVED", headers=headers)
    assert inc_list.status_code == 200
    assert len(inc_list.json()) == 1

    detail = client.get(f"/api/incidents/{inc_id}", headers=headers)
    assert detail.status_code == 200
    stages = [step["stage"] for step in detail.json()["timeline"]]
    assert stages == ["DETECT", "DIAGNOSE", "EXECUTE", "VERIFY"]

    # Check reports summary
    summary = client.get("/api/reports/summary", headers=headers)
    assert summary.status_code == 200
    s_json = summary.json()
    assert s_json["availability_percent"] == 75.0
    assert s_json["auto_recovery_percent"] == 100.0
    assert s_json["average_mttd_seconds"] == 1.0
    assert s_json["average_mttr_seconds"] == 6.0

    # Check recovery history & stats
    hist = client.get("/api/recovery/history", headers=headers)
    assert hist.status_code == 200 and len(hist.json()) == 1
    stats = client.get("/api/recovery/stats", headers=headers)
    assert stats.status_code == 200 and stats.json()[0]["success_rate_percent"] == 100.0

    # Check rule PATCH & policy PUT
    rules = client.get(f"/api/rules?app_id={app_id}", headers=headers).json()
    patch_r = client.patch(
        f"/api/rules/{rules[0]['id']}",
        headers=headers,
        json={"threshold_value": 92.0, "consecutive_required": 4},
    )
    assert patch_r.status_code == 200
    assert patch_r.json()["threshold_value"] == 92.0

    pol_resp = client.put(
        "/api/policies/overload",
        headers=headers,
        json={"actions": ["clear_cache", "scale_out"], "cooldown_seconds": 45, "max_attempts": 2, "enabled": True},
    )
    assert pol_resp.status_code == 200
    assert pol_resp.json()["actions"] == ["clear_cache", "scale_out"]

    # Create + delete custom threshold rule
    new_rule = client.post(
        "/api/rules",
        headers=headers,
        json={
            "app_id": app_id,
            "metric_name": "disk_percent",
            "operator": "gt",
            "threshold_value": 95.0,
            "consecutive_required": 2,
            "severity": "MEDIUM",
        },
    )
    assert new_rule.status_code == 201
    del_rule = client.delete(f"/api/rules/{new_rule.json()['id']}", headers=headers)
    assert del_rule.status_code == 200

    # Manual recovery dry-run & orchestrator status/tick
    manual = client.post(
        f"/api/apps/{app_id}/actions/clear_cache?dry_run=true", headers=headers
    )
    assert manual.status_code == 200
    assert manual.json()["dry_run"] is True

    orch_status = client.get("/api/orchestrator/status", headers=headers)
    assert orch_status.status_code == 200

    del_app = client.delete(f"/api/apps/{app_id}", headers=headers)
    assert del_app.status_code == 200


def test_notifications_and_websocket_live_stream(api_client) -> None:
    """Alert settings, test alert dispatch, and WebSocket /ws/live work cleanly."""
    client, _ = api_client
    settings = Settings()
    token = _login(client, settings.default_admin_email, settings.default_admin_password)
    headers = {"Authorization": f"Bearer {token}"}

    # Update alert settings
    put_resp = client.put(
        "/api/alerts/settings",
        headers=headers,
        json={
            "email_enabled": True,
            "slack_enabled": True,
            "telegram_enabled": True,
            "notify_on_detect": True,
            "notify_on_resolve": True,
            "notify_on_escalate": True,
            "admin_email": "ops@example.com",
            "slack_webhook_url": "https://hooks.slack.test/services/123",
            "telegram_chat_id": "123456",
        },
    )
    assert put_resp.status_code == 200

    with patch.object(NotificationService, "_send_slack", new=AsyncMock(return_value=("SENT", None))):
        test_alert = client.post("/api/alerts/test", headers=headers)
        assert test_alert.status_code == 200
        channels = {item["channel"]: item["status"] for item in test_alert.json()["dispatched"]}
        assert channels["slack"] == "SENT"
        assert channels["email"] == "SKIPPED"  # SMTP host empty in test env

    notif_list = client.get("/api/alerts/notifications", headers=headers)
    assert notif_list.status_code == 200
    assert len(notif_list.json()) >= 3

    # WebSocket stream_ready handshake, ping/pong, and live event broadcast
    with client.websocket_connect("/ws/live") as ws:
        ready = ws.receive_json()
        assert ready["type"] == "stream_ready"
        ws.send_text("ping")
        pong = ws.receive_json()
        assert pong["type"] == "pong"

        # Running orchestrator tick broadcasts real-time cycle_completed frame
        tick_resp = client.post("/api/orchestrator/tick", headers=headers)
        assert tick_resp.status_code == 200
        cycle_evt = ws.receive_json()
        assert cycle_evt["type"] == "cycle_completed"
