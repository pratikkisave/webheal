"""Tests for target-app health, metrics, and chaos endpoints."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app, state


@pytest.fixture(autouse=True)
def reset_chaos_state():
    """Ensure clean chaos state before and after each test."""
    state.reset()
    yield
    state.reset()


client = TestClient(app)


def test_health_and_root_ok() -> None:
    """Root and health endpoints return 200 when healthy."""
    res_root = client.get("/")
    assert res_root.status_code == 200
    assert res_root.json()["status"] == "running"

    res_health = client.get("/health")
    assert res_health.status_code == 200
    assert res_health.json()["status"] == "healthy"


def test_chaos_db_disconnect_and_reconnect() -> None:
    """DB disconnect makes /health return 503 until reconnected."""
    res = client.post("/chaos/db-disconnect")
    assert res.status_code == 200

    health_down = client.get("/health")
    assert health_down.status_code == 503
    assert health_down.json()["reason"] == "database_disconnected"

    reconnect = client.post("/admin/reconnect-db")
    assert reconnect.status_code == 200
    assert client.get("/health").status_code == 200


def test_chaos_error_rate_and_reset() -> None:
    """Setting error rate to 1.0 causes 500 responses on / until reset."""
    res = client.post("/chaos/error-rate", json={"rate": 1.0, "affect_health": False})
    assert res.status_code == 200

    err_resp = client.get("/")
    assert err_resp.status_code == 500

    reset_resp = client.post("/chaos/reset")
    assert reset_resp.status_code == 200
    assert client.get("/").status_code == 200


def test_chaos_memory_leak_and_cpu_spike() -> None:
    """Memory leak allocates requested MB and CPU spike starts/stops cleanly."""
    mem_res = client.post("/chaos/memory-leak", json={"mb": 4, "step_mb": 2, "interval_seconds": 0.0})
    assert mem_res.status_code == 200
    assert mem_res.json()["total_leaked_mb"] >= 4.0

    cpu_res = client.post("/chaos/cpu-spike", json={"duration_seconds": 1.0, "workers": 1})
    assert cpu_res.status_code == 200
    assert cpu_res.json()["status"] == "cpu_spike_started"

    info_res = client.get("/info")
    assert info_res.status_code == 200
    assert info_res.json()["chaos"]["leaked_memory_mb"] >= 4.0


def test_chaos_crash_and_hang_and_metrics() -> None:
    """Crash (without process exit), hang, and Prometheus metrics work cleanly."""
    crash_res = client.post("/chaos/crash", json={"exit_process": False})
    assert crash_res.status_code == 200
    assert client.get("/health").status_code == 503

    client.post("/chaos/reset")
    hang_res = client.post("/chaos/hang", json={"delay_seconds": 0.1, "duration_seconds": 5.0})
    assert hang_res.status_code == 200
    assert client.get("/health").status_code == 200

    metrics_res = client.get("/metrics")
    assert metrics_res.status_code == 200
    assert "target_app_requests_total" in metrics_res.text
