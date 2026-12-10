"""Phase 2 tests: Monitoring collector, threshold rules, z-score, and IsolationForest."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.db import Base
from app.modules.detection.detector import FaultDetector
from app.modules.knowledge.models import Application, MetricSample, ThresholdRule
from app.modules.monitoring.collector import MonitoringService, ensure_default_rules
from app.modules.monitoring.docker_inspector import DockerInspector
from app.modules.monitoring.schemas import ContainerTelemetry, MetricSnapshot


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    """Create an isolated in-memory SQLite async session per test."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        yield session

    await engine.dispose()


async def _create_app(session: AsyncSession, name: str = "target-app-primary") -> Application:
    """Helper to create a test Application and default threshold rules."""
    app = Application(
        name=name,
        base_url="http://127.0.0.1:18001",
        health_url="http://127.0.0.1:18001/health",
        container_name="target-app-primary",
    )
    session.add(app)
    await session.flush()
    await ensure_default_rules(session, app.id)
    await session.commit()
    return app


@pytest.mark.asyncio
async def test_monitoring_collector_persists_samples_and_handles_http_probe(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """MonitoringService collects HTTP + container telemetry and stores MetricSample."""
    app = await _create_app(db_session)

    inspector = DockerInspector()
    inspector.inspect = AsyncMock(  # type: ignore[method-assign]
        return_value=ContainerTelemetry(
            status="running",
            cpu_percent=22.5,
            memory_percent=41.0,
            memory_usage_mb=128.0,
            image="selfheal-target-app:1.0.0",
            recent_logs=["GET /health 200"],
            source="docker_sdk",
        )
    )
    collector = MonitoringService(docker_inspector=inspector)
    collector._probe_http = AsyncMock(  # type: ignore[method-assign]
        return_value={
            "health_ok": True,
            "status_code": 200,
            "response_time_ms": 14.2,
            "db_connected": True,
            "error_rate": 0.0,
            "extra_logs": [],
            "raw_meta": {"health_payload": {"status": "healthy", "db": "connected"}},
        }
    )

    snapshot = await collector.collect_for_app(db_session, app)
    assert snapshot.health_ok is True
    assert snapshot.cpu_percent == 22.5
    assert snapshot.memory_percent == 41.0
    assert app.status == "UP"

    stored = (
        await db_session.execute(select(MetricSample).where(MetricSample.app_id == app.id))
    ).scalars().all()
    assert len(stored) == 1
    assert stored[0].response_time_ms == 14.2


@pytest.mark.asyncio
async def test_threshold_consecutive_cpu_and_immediate_health_breach(
    db_session: AsyncSession,
) -> None:
    """CPU rule fires only after 3 consecutive checks; health failure fires immediately."""
    app = await _create_app(db_session)
    detector = FaultDetector()
    base_time = datetime.now(timezone.utc)

    for step in range(2):
        snap = MetricSnapshot(
            app_id=app.id,
            app_name=app.name,
            timestamp=base_time + timedelta(seconds=step * 5),
            health_ok=True,
            status_code=200,
            response_time_ms=25.0,
            cpu_percent=91.0,
            memory_percent=50.0,
            disk_percent=30.0,
            error_rate=0.0,
            db_connected=True,
            container_status="running",
        )
        events = await detector.evaluate_thresholds(db_session, snap)
        assert not any(e.fault_type == "high_cpu" for e in events)

    # 3rd consecutive high CPU check triggers FaultEvent
    snap3 = MetricSnapshot(
        app_id=app.id,
        app_name=app.name,
        timestamp=base_time + timedelta(seconds=10),
        health_ok=True,
        status_code=200,
        response_time_ms=25.0,
        cpu_percent=93.5,
        memory_percent=50.0,
        disk_percent=30.0,
        error_rate=0.0,
        db_connected=True,
        container_status="running",
    )
    events3 = await detector.evaluate_thresholds(db_session, snap3)
    assert any(e.fault_type == "high_cpu" and e.source == "threshold" for e in events3)

    # Health failure + DB disconnect triggers immediately
    snap_down = MetricSnapshot(
        app_id=app.id,
        app_name=app.name,
        timestamp=base_time + timedelta(seconds=15),
        health_ok=False,
        status_code=503,
        response_time_ms=40.0,
        cpu_percent=10.0,
        memory_percent=50.0,
        disk_percent=30.0,
        error_rate=0.0,
        db_connected=False,
        container_status="running",
    )
    down_events = await detector.evaluate_thresholds(db_session, snap_down)
    fault_types = {e.fault_type for e in down_events}
    assert "health_check_failed" in fault_types
    assert "database_disconnected" in fault_types


@pytest.mark.asyncio
async def test_zscore_and_isolation_forest_anomaly_detection(
    db_session: AsyncSession,
) -> None:
    """Rolling z-score and IsolationForest detect sudden multi-metric spikes."""
    app = await _create_app(db_session)
    detector = FaultDetector(
        zscore_min_samples=10,
        zscore_threshold=3.0,
        isoforest_min_samples=15,
        isoforest_contamination=0.05,
    )
    base_time = datetime.now(timezone.utc) - timedelta(minutes=5)

    # Seed 20 healthy baseline samples
    for idx in range(20):
        sample = MetricSample(
            app_id=app.id,
            timestamp=base_time + timedelta(seconds=idx * 5),
            health_ok=True,
            status_code=200,
            response_time_ms=20.0 + (idx % 3),
            cpu_percent=15.0 + (idx % 4),
            memory_percent=35.0 + (idx % 2),
            disk_percent=25.0,
            error_rate=0.0,
            db_connected=True,
            container_status="running",
        )
        db_session.add(sample)
    await db_session.commit()

    # Anomalous spike that stays below static thresholds (e.g. latency 650ms, cpu 72%, err 0.04)
    # but is a massive statistical outlier relative to baseline
    anomaly_snap = MetricSnapshot(
        app_id=app.id,
        app_name=app.name,
        timestamp=base_time + timedelta(seconds=21 * 5),
        health_ok=True,
        status_code=200,
        response_time_ms=650.0,
        cpu_percent=72.0,
        memory_percent=68.0,
        disk_percent=25.0,
        error_rate=0.04,
        db_connected=True,
        container_status="running",
    )

    events = await detector.analyze(db_session, anomaly_snap)
    sources = {e.source for e in events}
    assert "z_score" in sources
    assert "isolation_forest" in sources


@pytest.mark.asyncio
async def test_healthy_sample_triggers_no_false_positives(
    db_session: AsyncSession,
) -> None:
    """Normal telemetry matching baseline produces zero FaultEvents."""
    app = await _create_app(db_session)
    detector = FaultDetector(
        zscore_min_samples=10,
        isoforest_min_samples=15,
    )
    base_time = datetime.now(timezone.utc) - timedelta(minutes=5)

    for idx in range(20):
        sample = MetricSample(
            app_id=app.id,
            timestamp=base_time + timedelta(seconds=idx * 5),
            health_ok=True,
            status_code=200,
            response_time_ms=20.0 + (idx % 3),
            cpu_percent=15.0 + (idx % 4),
            memory_percent=35.0 + (idx % 2),
            disk_percent=25.0,
            error_rate=0.0,
            db_connected=True,
            container_status="running",
        )
        db_session.add(sample)
    await db_session.commit()

    healthy_snap = MetricSnapshot(
        app_id=app.id,
        app_name=app.name,
        timestamp=base_time + timedelta(seconds=21 * 5),
        health_ok=True,
        status_code=200,
        response_time_ms=21.0,
        cpu_percent=16.0,
        memory_percent=35.5,
        disk_percent=25.0,
        error_rate=0.0,
        db_connected=True,
        container_status="running",
    )

    events = await detector.analyze(db_session, healthy_snap)
    assert events == []

