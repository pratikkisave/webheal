"""Docker SDK inspector for reading container stats, status, and recent logs."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import docker
from docker.errors import DockerException, NotFound
import psutil

from app.modules.monitoring.schemas import ContainerTelemetry

logger = logging.getLogger("selfheal.monitoring.docker")


class DockerInspector:
    """Reads container CPU, memory, status, and logs via Docker SDK with psutil fallback."""

    def __init__(self) -> None:
        self._client: docker.DockerClient | None = None
        self._docker_unavailable_logged = False

    def _get_client(self) -> docker.DockerClient | None:
        """Lazily initialize and cache the Docker SDK client."""
        if self._client is not None:
            return self._client
        try:
            client = docker.from_env()
            client.ping()
            self._client = client
            return self._client
        except Exception as exc:  # noqa: BLE001
            if not self._docker_unavailable_logged:
                logger.warning(
                    "Docker daemon unreachable (%s); using psutil/HTTP telemetry fallback.", exc
                )
                self._docker_unavailable_logged = True
            return None

    @staticmethod
    def _calculate_cpu_percent(stats: dict[str, Any]) -> float:
        """Compute Docker container CPU percentage from stats payload."""
        try:
            cpu_delta = (
                stats["cpu_stats"]["cpu_usage"]["total_usage"]
                - stats["precpu_stats"]["cpu_usage"]["total_usage"]
            )
            system_delta = (
                stats["cpu_stats"].get("system_cpu_usage", 0)
                - stats["precpu_stats"].get("system_cpu_usage", 0)
            )
            online_cpus = stats["cpu_stats"].get("online_cpus") or len(
                stats["cpu_stats"]["cpu_usage"].get("percpu_usage") or [1]
            )
            if system_delta > 0 and cpu_delta >= 0:
                return round((cpu_delta / system_delta) * online_cpus * 100.0, 2)
        except (KeyError, TypeError, ZeroDivisionError):
            pass
        return 0.0

    @staticmethod
    def _calculate_memory_stats(stats: dict[str, Any]) -> tuple[float, float]:
        """Return (memory_percent, memory_usage_mb) from Docker stats payload."""
        try:
            mem_stats = stats["memory_stats"]
            usage = float(mem_stats.get("usage", 0))
            cache = float(mem_stats.get("stats", {}).get("cache", 0))
            actual_usage = max(0.0, usage - cache)
            limit = float(mem_stats.get("limit", 0))
            usage_mb = round(actual_usage / (1024 * 1024), 2)
            percent = round((actual_usage / limit) * 100.0, 2) if limit > 0 else 0.0
            return percent, usage_mb
        except (KeyError, TypeError, ZeroDivisionError):
            return 0.0, 0.0

    def _inspect_sync(self, container_name: str, log_tail: int = 40) -> ContainerTelemetry:
        """Synchronously inspect a container using Docker SDK or fallback to psutil."""
        client = self._get_client()
        if client is None:
            mem = psutil.virtual_memory()
            cpu = psutil.cpu_percent(interval=None)
            return ContainerTelemetry(
                status="local_process",
                cpu_percent=round(float(cpu), 2),
                memory_percent=round(float(mem.percent), 2),
                memory_usage_mb=round(float(mem.used) / (1024 * 1024), 2),
                source="psutil_fallback",
            )

        try:
            container = client.containers.get(container_name)
            container.reload()
            attrs = container.attrs or {}
            state = attrs.get("State", {})
            status = state.get("Status", container.status or "unknown")
            restart_count = int(attrs.get("RestartCount", 0))
            image_tags = container.image.tags if container.image else []
            image = image_tags[0] if image_tags else attrs.get("Config", {}).get("Image", "")

            raw_logs = container.logs(tail=log_tail, timestamps=False)
            log_lines = [
                line.strip()
                for line in raw_logs.decode("utf-8", errors="replace").splitlines()
                if line.strip()
            ]

            cpu_pct = 0.0
            mem_pct = 0.0
            mem_mb = 0.0
            if status == "running":
                stats = container.stats(stream=False)
                cpu_pct = self._calculate_cpu_percent(stats)
                mem_pct, mem_mb = self._calculate_memory_stats(stats)

            return ContainerTelemetry(
                status=status,
                cpu_percent=cpu_pct,
                memory_percent=mem_pct,
                memory_usage_mb=mem_mb,
                image=image,
                restart_count=restart_count,
                recent_logs=log_lines,
                source="docker_sdk",
            )
        except NotFound:
            logger.error("Container '%s' not found via Docker SDK", container_name)
            return ContainerTelemetry(
                status="not_found",
                recent_logs=[f"Container {container_name} not found"],
                source="docker_sdk",
            )
        except DockerException as exc:
            logger.error("Docker SDK error inspecting '%s': %s", container_name, exc)
            return ContainerTelemetry(
                status="docker_error",
                recent_logs=[str(exc)],
                source="docker_sdk",
            )

    async def inspect(self, container_name: str, log_tail: int = 40) -> ContainerTelemetry:
        """Asynchronously inspect a container without blocking the event loop."""
        return await asyncio.to_thread(self._inspect_sync, container_name, log_tail)
