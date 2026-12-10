"""Basic Phase 1 tests for platform backend health and root endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import Settings, get_engine_connect_args, normalize_database_url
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


def test_supabase_database_url_normalization() -> None:
    """Supabase postgresql:// URLs normalize to postgresql+asyncpg with TLS enabled."""
    raw = "postgresql://postgres:secret@db.fginwufqmmavxjbnwzyr.supabase.co:5432/postgres?sslmode=require"
    normalized, ssl_req = normalize_database_url(raw)
    assert normalized == "postgresql+asyncpg://postgres:secret@db.fginwufqmmavxjbnwzyr.supabase.co:5432/postgres"
    assert ssl_req is True
    assert get_engine_connect_args(raw, ssl_req) == {"ssl": "require", "statement_cache_size": 0}
    cfg = Settings(database_url=raw)
    assert cfg.database_url == normalized
    assert cfg.database_ssl is True
