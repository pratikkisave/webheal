"""Phase 3 tests: Diagnosis, Recovery policies/actions, Verification, and MAPE-K Orchestrator."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings
from app.core.db import Base
from app.modules.detection.detector import FaultDetector
from app.modules.detection.schemas import FaultEvent
from app.modules.diagnosis.diagnoser import RootCauseDiagnoser
from app.modules.knowledge.models import Application, Incident, MetricSample, RecoveryActionLog
from app.modules.monitoring.collector import MonitoringService, ensure_default_rules
from app.modules.monitoring.docker_inspector import DockerInspector
from app.modules.monitoring.schemas import ContainerTelemetry, MetricSnapshot
from app.modules.recovery.executor import RecoveryExecutor
from app.modules.recovery.policy import PolicyEngine, ensure_default_policies
from app.modules.verification.verifier import RecoveryVerifier
from app.orchestrator.loop import MAPEKOrchestrator


@pytest_asyncio.fixture
async def db_session_factory():
    """Create an isolated in-memory SQLite async engine and session factory."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    yield factory
    await engine.dispose()


async def _seed_app(
    session: AsyncSession,
    image: str = "selfheal-target-app:1.0.0",
    last_stable_image: str = "selfheal-target-app:1.0.0",
) -> Application:
    """Create a test Application with default rules and policies."""
    app = Application(
        name="target-primary",
        base_url="http://127.0.0.1:18001",
        health_url="http://127.0.0.1:18001/health",
        container_name="target-app-primary",
        image=image,
        last_stable_image=last_stable_image,
    )
    session.add(app)
    await session.flush()
    await ensure_default_rules(session, app.id)
    await ensure_default_policies(session)
    await session.commit()
    return app


def _make_fault(app: Application, fault_type: str, severity: str = "CRITICAL") -> FaultEvent:
    """Build a synthetic FaultEvent."""
    return FaultEvent(
        app_id=app.id,
        app_name=app.name,
        fault_type=fault_type,
        severity=severity,
        source="threshold",
        timestamp=datetime.now(timezone.utc),
        message=f"Synthetic {fault_type}",
        evidence={"synthetic": True},
    )


@pytest.mark.asyncio
async def test_diagnoser_all_six_root_causes(db_session_factory) -> None:
    """RootCauseDiagnoser classifies all 6 fault types accurately."""
    diagnoser = RootCauseDiagnoser()
    now = datetime.now(timezone.utc)

    async with db_session_factory() as session:
        app = await _seed_app(session)

        # 1. db_failure
        snap_db = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=False, status_code=503, response_time_ms=15.0,
            cpu_percent=10.0, memory_percent=40.0, disk_percent=30.0,
            error_rate=0.0, db_connected=False, container_status="running",
            recent_logs=["ERROR: PostgreSQL connection lost"],
        )
        res_db = await diagnoser.diagnose(session, app, snap_db, [_make_fault(app, "database_disconnected")])
        assert res_db is not None and res_db.fault_type == "db_failure"

        # 2. crash (even when db_connected is False because process is unreachable)
        snap_crash = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=False, status_code=0, response_time_ms=5.0,
            cpu_percent=0.0, memory_percent=0.0, disk_percent=30.0,
            error_rate=0.0, db_connected=False, container_status="exited",
            recent_logs=["Container exited with code 137"],
        )
        res_crash = await diagnoser.diagnose(session, app, snap_crash, [_make_fault(app, "health_check_failed")])
        assert res_crash is not None and res_crash.fault_type == "crash"

        # 3. memory_leak (steadily rising memory + OOM log)
        for idx, mem in enumerate([50.0, 60.0, 72.0, 84.0]):
            session.add(
                MetricSample(
                    app_id=app.id,
                    timestamp=now - timedelta(seconds=(4 - idx) * 5),
                    health_ok=True, status_code=200, response_time_ms=20.0,
                    cpu_percent=20.0, memory_percent=mem, disk_percent=30.0,
                    error_rate=0.0, db_connected=True, container_status="running",
                )
            )
        await session.commit()
        snap_mem = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=True, status_code=200, response_time_ms=40.0,
            cpu_percent=25.0, memory_percent=92.0, disk_percent=30.0,
            error_rate=0.0, db_connected=True, container_status="running",
            recent_logs=["OutOfMemory warning: leaked 128 MB"],
        )
        res_mem = await diagnoser.diagnose(session, app, snap_mem, [_make_fault(app, "high_memory")])
        assert res_mem is not None and res_mem.fault_type == "memory_leak"

        # 4. hang
        snap_hang = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=False, status_code=0, response_time_ms=5005.0,
            cpu_percent=12.0, memory_percent=40.0, disk_percent=30.0,
            error_rate=0.0, db_connected=True, container_status="running",
            recent_logs=["Health probe timeout after 5.0s"],
        )
        res_hang = await diagnoser.diagnose(session, app, snap_hang, [_make_fault(app, "high_latency")])
        assert res_hang is not None and res_hang.fault_type == "hang"

        # 5. overload
        snap_overload = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=True, status_code=200, response_time_ms=450.0,
            cpu_percent=95.0, memory_percent=55.0, disk_percent=30.0,
            error_rate=0.2, db_connected=True, container_status="running",
            recent_logs=["High request concurrency"],
        )
        res_overload = await diagnoser.diagnose(session, app, snap_overload, [_make_fault(app, "high_cpu")])
        assert res_overload is not None and res_overload.fault_type == "overload"

        # 6. bad_deployment
        app.image = "selfheal-target-app:2.0.0-broken"
        snap_deploy = MetricSnapshot(
            app_id=app.id, app_name=app.name, timestamp=now,
            health_ok=False, status_code=500, response_time_ms=10.0,
            cpu_percent=15.0, memory_percent=40.0, disk_percent=30.0,
            error_rate=0.8, db_connected=True, container_status="running",
            recent_logs=["ModuleNotFoundError after deploy"],
        )
        res_deploy = await diagnoser.diagnose(session, app, snap_deploy, [_make_fault(app, "health_check_failed")])
        assert res_deploy is not None and res_deploy.fault_type == "bad_deployment"


@pytest.mark.asyncio
async def test_policy_preferred_action_learning_and_cooldown(db_session_factory) -> None:
    """PolicyEngine prefers previously successful actions and enforces cooldowns."""
    engine = PolicyEngine()
    async with db_session_factory() as session:
        app = await _seed_app(session)
        inc = Incident(app_id=app.id, fault_type="hang", severity="HIGH", status="RESOLVED")
        session.add(inc)
        await session.flush()

        # Simulate that clear_cache worked twice in the past for 'hang'
        for idx in range(2):
            session.add(
                RecoveryActionLog(
                    incident_id=inc.id,
                    app_id=app.id,
                    action_name="clear_cache",
                    attempt_number=idx + 1,
                    dry_run=False,
                    success=True,
                    verified_healthy=True,
                    executed_at=datetime.now(timezone.utc),
                )
            )
        await session.commit()

        ordered, policy = await engine.get_ordered_actions(session, "hang")
        assert policy is not None
        assert ordered[0] == "clear_cache"
        assert await engine.is_in_cooldown(session, app.id, cooldown_seconds=30) is True
        assert await engine.is_in_cooldown(session, app.id, cooldown_seconds=30, current_incident_id=inc.id) is False


@pytest.mark.asyncio
async def test_orchestrator_container_kill_triggers_docker_restart_and_resolves(
    db_session_factory,
) -> None:
    """Killing target container causes MAPE-K loop to diagnose crash, restart container, and resolve."""
    async with db_session_factory() as session:
        app = await _seed_app(session)
        app_id = app.id

    container_alive = {"up": False}
    mock_container = MagicMock()
    mock_container.attrs = {"State": {"Status": "exited"}}

    def _start() -> None:
        container_alive["up"] = True
        mock_container.attrs = {"State": {"Status": "running"}}

    mock_container.start.side_effect = _start
    mock_container.restart.side_effect = _start

    mock_docker_client = MagicMock()
    mock_docker_client.ping.return_value = True
    mock_docker_client.containers.get.return_value = mock_container

    inspector = DockerInspector()
    async def _fake_inspect(_name: str, log_tail: int = 40) -> ContainerTelemetry:
        if container_alive["up"]:
            return ContainerTelemetry(status="running", cpu_percent=12.0, memory_percent=35.0, source="docker_sdk")
        return ContainerTelemetry(
            status="exited",
            cpu_percent=0.0,
            memory_percent=0.0,
            recent_logs=["Container exited with code 137"],
            source="docker_sdk",
        )
    inspector.inspect = _fake_inspect  # type: ignore[method-assign]

    monitoring = MonitoringService(docker_inspector=inspector)
    async def _fake_probe(_app: Application):
        if container_alive["up"]:
            return {
                "health_ok": True, "status_code": 200, "response_time_ms": 12.0,
                "db_connected": True, "error_rate": 0.0, "extra_logs": [], "raw_meta": {},
            }
        return {
            "health_ok": False, "status_code": 0, "response_time_ms": 5.0,
            "db_connected": True, "error_rate": 0.0,
            "extra_logs": ["Health probe connection error: Connection refused"],
            "raw_meta": {},
        }
    monitoring._probe_http = _fake_probe  # type: ignore[method-assign]

    verifier = RecoveryVerifier()
    verifier.verify_health = AsyncMock(  # type: ignore[method-assign]
        side_effect=lambda *_args, **_kw: (container_alive["up"], "Verified HTTP 200")
    )

    events_seen: list[str] = []
    async def _on_event(evt_type: str, _payload: dict) -> None:
        events_seen.append(evt_type)

    executor = RecoveryExecutor(docker_client_factory=lambda: mock_docker_client)
    orchestrator = MAPEKOrchestrator(
        session_factory=db_session_factory,
        monitoring=monitoring,
        detector=FaultDetector(),
        diagnoser=RootCauseDiagnoser(),
        policy_engine=PolicyEngine(),
        executor=executor,
        verifier=verifier,
        on_event=_on_event,
    )

    cycle_results = await orchestrator.run_once(
        verify_window_seconds=1.0, verify_poll_seconds=0.1, required_verify_successes=1
    )
    assert len(cycle_results) == 1
    res = cycle_results[0]
    assert res["diagnosis"]["fault_type"] == "crash"
    assert res["incident_status"] == "RESOLVED"
    assert res["actions_taken"][0]["action"] == "restart_service"
    assert res["actions_taken"][0]["verified_healthy"] is True
    assert mock_container.start.called
    assert "fault_detected" in events_seen
    assert "incident_resolved" in events_seen

    async with db_session_factory() as session:
        inc = (await session.execute(select(Incident).where(Incident.app_id == app_id))).scalar_one()
        assert inc.status == "RESOLVED"
        assert inc.auto_recovered is True
        assert inc.mttr_seconds is not None


@pytest.mark.asyncio
async def test_orchestrator_escalates_after_max_attempts_and_survives_stage_exception(
    db_session_factory,
) -> None:
    """Failed recovery retries escalate incident; exceptions in one app do not crash loop."""
    async with db_session_factory() as session:
        await _seed_app(session)

    inspector = DockerInspector()
    inspector.inspect = AsyncMock(  # type: ignore[method-assign]
        return_value=ContainerTelemetry(
            status="exited", recent_logs=["Fatal crash"], source="docker_sdk"
        )
    )
    monitoring = MonitoringService(docker_inspector=inspector)
    monitoring._probe_http = AsyncMock(  # type: ignore[method-assign]
        return_value={
            "health_ok": False, "status_code": 0, "response_time_ms": 5.0,
            "db_connected": True, "error_rate": 0.0,
            "extra_logs": ["Connection refused"], "raw_meta": {},
        }
    )

    executor = RecoveryExecutor(docker_client_factory=MagicMock(side_effect=RuntimeError("no docker")))
    verifier = RecoveryVerifier()
    verifier.verify_health = AsyncMock(return_value=(False, "Still down"))  # type: ignore[method-assign]

    events_seen: list[str] = []
    async def _on_event(evt_type: str, _payload: dict) -> None:
        events_seen.append(evt_type)

    orchestrator = MAPEKOrchestrator(
        session_factory=db_session_factory,
        monitoring=monitoring,
        executor=executor,
        verifier=verifier,
        on_event=_on_event,
    )

    res = await orchestrator.run_once(verify_window_seconds=0.5, required_verify_successes=1)
    assert res[0]["incident_status"] == "ESCALATED"
    assert "incident_escalated" in events_seen

    # Now verify loop resilience when monitoring raises unexpectedly
    monitoring.collect_for_app = AsyncMock(side_effect=RuntimeError("boom"))  # type: ignore[method-assign]
    res_err = await orchestrator.run_once()
    assert res_err == []
    assert orchestrator.last_error == "boom"
    assert orchestrator.cycles_completed == 2


@pytest.mark.asyncio
async def test_dry_run_and_nginx_reroute(tmp_path: Path, db_session_factory) -> None:
    """Dry-run avoids mutation and reroute_traffic updates Nginx upstream.conf cleanly."""
    conf_file = tmp_path / "upstream.conf"
    conf_file.write_text(
        "upstream target_backend {\n"
        "    server target-app-primary:8001 max_fails=2 fail_timeout=5s;\n"
        "    server target-app-standby:8001 backup;\n"
        "}\n",
        encoding="utf-8",
    )

    async with db_session_factory() as session:
        app = await _seed_app(session)

    settings = Settings(nginx_upstream_conf_path=str(conf_file), dry_run_mode=False)
    executor = RecoveryExecutor(
        settings=settings,
        docker_client_factory=MagicMock(side_effect=RuntimeError("no docker")),
    )

    dry_res = await executor.execute("restart_service", app, dry_run=True)
    assert dry_res.dry_run is True
    assert dry_res.success is True

    reroute_res = await executor.execute("reroute_traffic", app, dry_run=False)
    assert reroute_res.success is True
    updated = conf_file.read_text(encoding="utf-8")
    assert "server target-app-standby:8001 max_fails=2" in updated
    assert "server target-app-primary:8001 backup;" in updated
