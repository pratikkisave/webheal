"""Basic Phase 1 tests for platform backend health and root endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_platform_root() -> None:
    """Root endpoint reports service identity."""
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["status"] == "running"


def test_platform_health() -> None:
    """Health endpoint returns 200 with status and database fields."""
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] in {"healthy", "degraded"}
    assert "database" in payload
