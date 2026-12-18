"""Backend tests for Contact 2 persistence, rate limiting, OpenAPI tags, and Prometheus counters."""

from __future__ import annotations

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
from app.modules.recovery.policy import ensure_default_policies


@pytest_asyncio.fixture
async def plan_client(monkeypatch: pytest.MonkeyPatch):
    """Provide an isolated in-memory TestClient for backend plan verification."""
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
    runtime.notifier = NotificationService(runtime.settings)
    app.state.runtime = runtime

    with TestClient(app) as client:
        yield client

    app.dependency_overrides.clear()
    await engine.dispose()


def test_contact_inquiry_persistence_and_admin_rbac(plan_client: TestClient) -> None:
    """Open Contact 2 submit works without login; admin listing and triage require admin JWT."""
    res = plan_client.post(
        "/api/public/contact",
        json={
            "name": "Aarav Shah",
            "email": "aarav@acme.io",
            "topic": "Enterprise Self-Healing",
            "message": "Interested in continuous Docker & Supabase monitoring.",
        },
    )
    assert res.status_code == 201, res.text
    created = res.json()
    assert created["ticket_code"].startswith("HX-")
    assert created["status"] == "OPEN"

    # Unauthenticated and viewer requests rejected on admin inquiry endpoints
    assert plan_client.get("/api/admin/inquiries").status_code == 401
    plan_client.post(
        "/api/auth/register",
        json={"email": "viewer2@healx.ai", "password": "viewer_pass_123", "full_name": "Viewer 2"},
    )
    v_tok = plan_client.post(
        "/api/auth/login",
        json={"email": "viewer2@healx.ai", "password": "viewer_pass_123"},
    ).json()["access_token"]
    assert (
        plan_client.get("/api/admin/inquiries", headers={"Authorization": f"Bearer {v_tok}"}).status_code
        == 403
    )

    # Authenticated admin can view and triage the inquiry
    settings = Settings()
    a_tok = plan_client.post(
        "/api/auth/login",
        json={"email": settings.default_admin_email, "password": settings.default_admin_password},
    ).json()["access_token"]
    admin_hdr = {"Authorization": f"Bearer {a_tok}"}

    inquiries = plan_client.get("/api/admin/inquiries", headers=admin_hdr)
    assert inquiries.status_code == 200
    assert any(item["ticket_code"] == created["ticket_code"] for item in inquiries.json())

    updated = plan_client.patch(
        f"/api/admin/inquiries/{created['id']}",
        headers=admin_hdr,
        json={"status": "RESOLVED", "admin_note": "Scheduled onboarding call."},
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "RESOLVED"
    assert updated.json()["admin_note"] == "Scheduled onboarding call."


def test_rate_limit_blocks_excessive_contact_requests(plan_client: TestClient) -> None:
    """Sliding-window rate limiter enforces 429 Too Many Requests with Retry-After header."""
    payload = {
        "name": "Load Tester",
        "email": "load@acme.io",
        "topic": "Technical Support",
        "message": "Testing rate limit boundary behavior cleanly.",
    }
    for _ in range(5):
        r = plan_client.post("/api/public/contact", json=payload)
        assert r.status_code == 201

    blocked = plan_client.post("/api/public/contact", json=payload)
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


def test_healx_metadata_openapi_tags_and_metrics(plan_client: TestClient) -> None:
    """OpenAPI schema uses HEALX AI branding & tags; Prometheus exposes HEALX counters."""
    assert app.title == "HEALX AI"
    spec = plan_client.get("/openapi.json")
    assert spec.status_code == 200
    tag_names = {t["name"] for t in spec.json().get("tags", [])}
    assert {"Telemetry", "Auth", "User Workspace", "Admin Operations"}.issubset(tag_names)

    # Trigger auth rejection & contact metric then read /metrics
    plan_client.get("/api/admin/inquiries")
    plan_client.post(
        "/api/public/contact",
        json={
            "name": "Metrics Check",
            "email": "metrics@acme.io",
            "topic": "Billing & Plans",
            "message": "Check Prometheus counter exposure.",
        },
    )
    metrics_resp = plan_client.get("/metrics")
    assert metrics_resp.status_code == 200
    assert "healx_contact_inquiries_total" in metrics_resp.text
    assert "healx_auth_rejections_total" in metrics_resp.text
