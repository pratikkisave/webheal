"""Automated fault-injection and Locust load-test experiment runner.

Executes end-to-end fault scenarios against a live target-app instance under the
MAPE-K orchestrator, measures Availability, MTTD, MTTR, and % Auto-Recovered,
and writes the measured report to docs/test_report.md.
"""

from __future__ import annotations

import asyncio
import csv
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import psutil
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "platform" / "backend"
TARGET_DIR = REPO_ROOT / "target-app"
REPORT_PATH = REPO_ROOT / "docs" / "test_report.md"

sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings  # noqa: E402
from app.core.db import Base  # noqa: E402
from app.modules.detection.detector import FaultDetector  # noqa: E402
from app.modules.knowledge.analytics import KnowledgeAnalytics  # noqa: E402
from app.modules.knowledge.models import Application, RecoveryPolicy, ThresholdRule  # noqa: E402
from app.modules.monitoring.collector import MonitoringService, ensure_default_rules  # noqa: E402
from app.modules.monitoring.docker_inspector import DockerInspector  # noqa: E402
from app.modules.monitoring.schemas import ContainerTelemetry  # noqa: E402
from app.modules.recovery.executor import RecoveryExecutor  # noqa: E402
from app.modules.recovery.policy import ensure_default_policies  # noqa: E402
from app.orchestrator.loop import MAPEKOrchestrator  # noqa: E402

PYTHON = sys.executable
TARGET_PORT = 18011
TARGET_URL = f"http://127.0.0.1:{TARGET_PORT}"


class ProcessAwareInspector(DockerInspector):
    """Inspects Docker container if available, else measures the target OS process with a 256MB budget."""

    def __init__(self, proc_holder: dict[str, subprocess.Popen[bytes] | None], mem_limit_mb: float = 256.0) -> None:
        super().__init__()
        self.proc_holder = proc_holder
        self.mem_limit_mb = mem_limit_mb

    async def inspect(self, container_name: str, log_tail: int = 40) -> ContainerTelemetry:
        telemetry = await super().inspect(container_name, log_tail=log_tail)
        if telemetry.source == "docker_sdk":
            return telemetry

        proc = self.proc_holder.get("proc")
        if proc is None or proc.poll() is not None:
            return ContainerTelemetry(
                status="exited",
                cpu_percent=0.0,
                memory_percent=0.0,
                memory_usage_mb=0.0,
                recent_logs=["Target process exited unexpectedly"],
                source="process_inspector",
            )
        try:
            ps_proc = psutil.Process(proc.pid)
            procs = [ps_proc, *ps_proc.children(recursive=True)]
            rss_bytes = sum(p.memory_info().rss for p in procs if p.is_running())
            rss_mb = round(rss_bytes / (1024 * 1024), 2)
            mem_pct = round(min(99.9, (rss_mb / self.mem_limit_mb) * 100.0), 2)
            cpu_pct = round(sum(p.cpu_percent(interval=0.05) for p in procs if p.is_running()), 2)
            return ContainerTelemetry(
                status="running",
                cpu_percent=cpu_pct,
                memory_percent=mem_pct,
                memory_usage_mb=rss_mb,
                recent_logs=[],
                source="process_inspector",
            )
        except psutil.Error:
            return ContainerTelemetry(status="exited", source="process_inspector")


def _kill_proc_tree(proc: subprocess.Popen[bytes] | None) -> None:
    """Terminate a process and all child processes cleanly (Windows venv launcher safe)."""
    if proc is None or proc.poll() is not None:
        return
    try:
        parent = psutil.Process(proc.pid)
        for child in parent.children(recursive=True):
            child.kill()
        parent.kill()
        proc.wait(timeout=4)
    except Exception:  # noqa: BLE001
        pass


def start_target_process(proc_holder: dict[str, subprocess.Popen[bytes] | None]) -> subprocess.Popen[bytes]:
    """Spawn target-app via Uvicorn on the experiment port."""
    proc = subprocess.Popen(
        [
            PYTHON,
            "-m",
            "uvicorn",
            "app.main:app",
            "--app-dir",
            str(TARGET_DIR),
            "--host",
            "127.0.0.1",
            "--port",
            str(TARGET_PORT),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    proc_holder["proc"] = proc
    return proc


async def wait_healthy(url: str, timeout: float = 12.0) -> None:
    """Wait until target-app responds HTTP 200 on /health."""
    deadline = time.monotonic() + timeout
    async with httpx.AsyncClient(timeout=1.5) as client:
        while time.monotonic() < deadline:
            try:
                resp = await client.get(f"{url}/health")
                if resp.status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.25)
    raise RuntimeError(f"Target app at {url} did not become healthy within {timeout}s")


def run_locust_headless(host: str, users: int = 15, spawn_rate: int = 5, run_seconds: int = 8, csv_prefix: Path | None = None) -> dict[str, Any]:
    """Run Locust headless load test and parse aggregated request statistics."""
    cmd = [
        PYTHON,
        "-m",
        "locust",
        "-f",
        str(REPO_ROOT / "scripts" / "locustfile.py"),
        "--headless",
        "-u",
        str(users),
        "-r",
        str(spawn_rate),
        "-t",
        f"{run_seconds}s",
        "--host",
        host,
        "--only-summary",
    ]
    if csv_prefix is not None:
        cmd.extend(["--csv", str(csv_prefix)])

    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    stats: dict[str, Any] = {"returncode": proc.returncode, "requests": 0, "failures": 0, "rps": 0.0, "avg_ms": 0.0}
    if csv_prefix is not None:
        stats_file = Path(f"{csv_prefix}_stats.csv")
        if stats_file.exists():
            with open(stats_file, "r", encoding="utf-8") as fp:
                for row in csv.DictReader(fp):
                    if row.get("Name") == "Aggregated":
                        stats["requests"] = int(float(row.get("Request Count", 0)))
                        stats["failures"] = int(float(row.get("Failure Count", 0)))
                        stats["rps"] = round(float(row.get("Requests/s", 0.0)), 2)
                        stats["avg_ms"] = round(float(row.get("Average Response Time", 0.0)), 2)
    return stats


async def main() -> None:
    """Execute the 5-scenario fault-injection suite and write docs/test_report.md."""
    db_path = REPO_ROOT / "scripts" / ".experiments_tmp.db"
    locust_prefix = REPO_ROOT / "scripts" / ".locust_tmp"
    for tmp_file in [db_path, *REPO_ROOT.glob("scripts/.locust_tmp*")]:
        if tmp_file.exists():
            tmp_file.unlink()

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_path.as_posix()}", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    proc_holder: dict[str, subprocess.Popen[bytes] | None] = {"proc": None}

    async def local_restart_hook(_app: Application) -> bool:
        _kill_proc_tree(proc_holder["proc"])
        start_target_process(proc_holder)
        await wait_healthy(TARGET_URL)
        return True

    async with session_factory() as session:
        app = Application(
            name="target-app-experiment",
            base_url=TARGET_URL,
            health_url=f"{TARGET_URL}/health",
            container_name="target-app-primary",
        )
        session.add(app)
        await session.flush()
        await ensure_default_rules(session, app.id)
        await ensure_default_policies(session)
        # Allow immediate sequential scenario tests and include restart_service fallback for overload
        await session.execute(update(RecoveryPolicy).values(cooldown_seconds=0))
        await session.execute(
            update(RecoveryPolicy)
            .where(RecoveryPolicy.fault_type == "overload")
            .values(actions=["scale_out", "restart_service"], max_attempts=2)
        )
        await session.execute(
            update(ThresholdRule)
            .where(ThresholdRule.metric_name == "error_rate")
            .values(consecutive_required=1)
        )
        await session.execute(
            update(ThresholdRule)
            .where(ThresholdRule.metric_name == "response_time_ms")
            .values(consecutive_required=1)
        )
        await session.commit()

    inspector = ProcessAwareInspector(proc_holder, mem_limit_mb=256.0)
    monitoring = MonitoringService(docker_inspector=inspector, http_timeout_seconds=3.0)
    detector = FaultDetector()
    executor = RecoveryExecutor(settings=Settings(recovery_cooldown_seconds=0))
    executor.register_local_restart_hook("target-app-primary", local_restart_hook)
    orchestrator = MAPEKOrchestrator(
        session_factory=session_factory,
        settings=Settings(recovery_cooldown_seconds=0),
        monitoring=monitoring,
        detector=detector,
        executor=executor,
    )

    scenario_results: list[dict[str, Any]] = []
    locust_before: dict[str, Any] = {}
    locust_during_fault: dict[str, Any] = {}
    locust_after_heal: dict[str, Any] = {}

    start_target_process(proc_holder)
    try:
        await wait_healthy(TARGET_URL)

        # Collect 6 healthy baseline monitoring samples
        for _ in range(6):
            await orchestrator.run_once(verify_window_seconds=4.0, verify_poll_seconds=0.4, required_verify_successes=1)
            await asyncio.sleep(0.2)

        # Scenario 1: Process Kill / Crash
        async with httpx.AsyncClient() as client:
            await client.post(f"{TARGET_URL}/chaos/crash", json={"exit_process": True})
        await asyncio.sleep(0.5)
        r1 = (await orchestrator.run_once(verify_window_seconds=8.0, verify_poll_seconds=0.4, required_verify_successes=2))[0]
        scenario_results.append({"name": "1. Process Crash (/chaos/crash)", **r1})

        # Scenario 2: Memory Leak (240 MB allocated inside 256 MB budget -> >90% RSS)
        async with httpx.AsyncClient(timeout=20.0) as client:
            await client.post(f"{TARGET_URL}/chaos/memory-leak", json={"mb": 240, "step_mb": 40, "interval_seconds": 0.05})
        r2 = (await orchestrator.run_once(verify_window_seconds=8.0, verify_poll_seconds=0.4, required_verify_successes=2))[0]
        scenario_results.append({"name": "2. Memory Leak (/chaos/memory-leak 240MB)", **r2})

        # Scenario 3: Database Disconnect
        async with httpx.AsyncClient() as client:
            await client.post(f"{TARGET_URL}/chaos/db-disconnect")
        r3 = (await orchestrator.run_once(verify_window_seconds=5.0, verify_poll_seconds=0.4, required_verify_successes=2))[0]
        scenario_results.append({"name": "3. Database Failure (/chaos/db-disconnect)", **r3})

        # Scenario 4: Hang / Unresponsive
        async with httpx.AsyncClient() as client:
            await client.post(f"{TARGET_URL}/chaos/hang", json={"delay_seconds": 3.5, "duration_seconds": 30.0})
        r4 = (await orchestrator.run_once(verify_window_seconds=8.0, verify_poll_seconds=0.4, required_verify_successes=2))[0]
        scenario_results.append({"name": "4. Service Hang (/chaos/hang 3.5s)", **r4})

        # Scenario 5: Heavy Traffic with Locust + Error-Rate Overload
        locust_before = await asyncio.to_thread(
            run_locust_headless, TARGET_URL, 15, 5, 5, REPO_ROOT / "scripts" / ".locust_tmp_before"
        )
        async with httpx.AsyncClient() as client:
            await client.post(f"{TARGET_URL}/chaos/error-rate", json={"rate": 0.5, "affect_health": False})

        locust_during_fault = await asyncio.to_thread(
            run_locust_headless, TARGET_URL, 20, 10, 5, REPO_ROOT / "scripts" / ".locust_tmp_fault"
        )
        r5 = (await orchestrator.run_once(verify_window_seconds=8.0, verify_poll_seconds=0.4, required_verify_successes=2))[0]
        scenario_results.append({"name": "5. Heavy Traffic + Overload (/chaos/error-rate + Locust)", **r5})

        locust_after_heal = await asyncio.to_thread(
            run_locust_headless, TARGET_URL, 20, 10, 5, REPO_ROOT / "scripts" / ".locust_tmp_after"
        )

        # Collect 5 post-recovery healthy checks
        for _ in range(5):
            await orchestrator.run_once(verify_window_seconds=4.0, verify_poll_seconds=0.4, required_verify_successes=1)

        async with session_factory() as session:
            summary = await KnowledgeAnalytics().compute_summary(session)
            from app.modules.knowledge.models import Incident
            incidents = (await session.execute(select(Incident).order_by(Incident.id))).scalars().all()
            inc_rows = [
                {
                    "id": i.id,
                    "fault_type": i.fault_type,
                    "status": i.status,
                    "action": i.resolved_by_action,
                    "mttd": i.mttd_seconds,
                    "mttr": i.mttr_seconds,
                    "auto_recovered": i.auto_recovered,
                    "confidence": i.diagnosis_confidence,
                }
                for i in incidents
            ]

        lines = [
            "# Fault-Injection & Self-Healing Experiment Report",
            "",
            f"- **Executed At (UTC)**: {datetime.now(timezone.utc).isoformat()}",
            f"- **Target Service**: `target-app` (`{TARGET_URL}`, 256 MB simulated container memory budget)",
            "- **Load Generator**: Locust headless (`20` concurrent users)",
            "",
            "## 1. Overall Measured Reliability Metrics",
            "",
            "| Metric | Measured Value |",
            "|---|---|",
            f"| **Availability %** | {summary['availability_percent']}% |",
            f"| **Total Incidents** | {summary['total_incidents']} |",
            f"| **Auto-Recovered %** | {summary['auto_recovery_percent']}% ({summary['auto_recovered_count']}/{summary['total_incidents']}) |",
            f"| **Average MTTD** | {summary['average_mttd_seconds']}s |",
            f"| **Average MTTR** | {summary['average_mttr_seconds']}s |",
            f"| **Baseline Manual MTTR (ref)** | {summary['comparison']['manual_avg_mttr_seconds']}s |",
            "",
            "## 2. Per-Scenario Fault-Injection Results",
            "",
            "| Scenario | Diagnosed Fault | Confidence | Recovery Action(s) | Outcome | MTTD (s) | MTTR (s) |",
            "|---|---|---|---|---|---|---|",
        ]

        inc_by_id = {row["id"]: row for row in inc_rows}
        for sc in scenario_results:
            inc = inc_by_id.get(sc.get("incident_id"))
            if inc is None:
                lines.append(f"| {sc['name']} | `none` | - | - | **NOT_TRIGGERED** | - | - |")
                continue
            actions_str = ", ".join(
                f"{a['action']} ({'ok' if a['verified_healthy'] else 'fallback'})"
                for a in sc.get("actions_taken", [])
            )
            lines.append(
                f"| {sc['name']} | `{inc['fault_type']}` | {inc['confidence']:.2f} | "
                f"{actions_str} | **{inc['status']}** | {inc['mttd']} | {inc['mttr']} |"
            )

        lines.extend(
            [
                "",
                "## 3. Locust Load-Test Measurements (Heavy Traffic Scenario)",
                "",
                "| Phase | Requests | Failures | Error Rate % | Throughput (RPS) | Avg Latency (ms) |",
                "|---|---|---|---|---|---|",
            ]
        )

        for label, stat in [
            ("Baseline (Healthy)", locust_before),
            ("During Fault (`error_rate=0.5`)", locust_during_fault),
            ("Post Auto-Recovery", locust_after_heal),
        ]:
            reqs = max(1, stat.get("requests", 0))
            fails = stat.get("failures", 0)
            err_pct = round((fails / reqs) * 100.0, 2) if stat.get("requests", 0) > 0 else 0.0
            lines.append(
                f"| {label} | {stat.get('requests', 0)} | {fails} | {err_pct}% | "
                f"{stat.get('rps', 0.0)} | {stat.get('avg_ms', 0.0)} |"
            )

        lines.extend(["", "## 4. Recovery Action Effectiveness", "", "| Action | Attempts | Verified Healthy | Success Rate % |", "|---|---|---|---|"])
        for act in summary["action_stats"]:
            lines.append(
                f"| `{act['action_name']}` | {act['total_attempts']} | {act['verified_healthy']} | {act['success_rate_percent']}% |"
            )

        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        REPORT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"REPORT_WRITTEN={REPORT_PATH}")
        print(f"SUMMARY={summary}")
    finally:
        _kill_proc_tree(proc_holder["proc"])
        await engine.dispose()
        for tmp_file in [db_path, *REPO_ROOT.glob("scripts/.locust_tmp*")]:
            if tmp_file.exists():
                tmp_file.unlink()


if __name__ == "__main__":
    asyncio.run(main())
