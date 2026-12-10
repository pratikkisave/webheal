"""Recovery action executor: Docker SDK, Redis, DB reconnect, and Nginx upstream reload."""

from __future__ import annotations

import asyncio
import logging
import os
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import docker
import httpx
import redis.asyncio as aioredis
from docker.errors import DockerException, NotFound

from app.core.config import Settings, get_settings
from app.modules.knowledge.models import Application

logger = logging.getLogger("selfheal.recovery.executor")


@dataclass
class ExecutionResult:
    """Outcome of a single recovery action execution."""

    action_name: str
    success: bool
    dry_run: bool
    details: str


LocalRestartHook = Callable[[Application], Awaitable[bool]]


class RecoveryExecutor:
    """Executes autonomous recovery actions against Docker containers, Redis, DB, and Nginx."""

    def __init__(
        self,
        settings: Settings | None = None,
        docker_client_factory: Callable[[], docker.DockerClient] | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self._docker_client_factory = docker_client_factory or docker.from_env
        self._local_restart_hooks: dict[str, LocalRestartHook] = {}

    def register_local_restart_hook(
        self, container_name: str, hook: LocalRestartHook
    ) -> None:
        """Register an async callback to restart a local process when Docker is absent."""
        self._local_restart_hooks[container_name] = hook

    def _get_docker_client(self) -> docker.DockerClient | None:
        """Return a connected Docker SDK client, or None if unavailable."""
        try:
            client = self._docker_client_factory()
            client.ping()
            return client
        except Exception as exc:  # noqa: BLE001
            logger.warning("Docker client unavailable in RecoveryExecutor: %s", exc)
            return None

    async def execute(
        self,
        action_name: str,
        app: Application,
        dry_run: bool | None = None,
    ) -> ExecutionResult:
        """Dispatch a named recovery action for the given target application."""
        is_dry_run = self.settings.dry_run_mode if dry_run is None else dry_run
        if is_dry_run:
            msg = f"[DRY-RUN] Would execute '{action_name}' on {app.name} ({app.container_name})"
            logger.info(msg)
            return ExecutionResult(
                action_name=action_name, success=True, dry_run=True, details=msg
            )

        handlers: dict[str, Callable[[Application], Awaitable[ExecutionResult]]] = {
            "restart_service": self._restart_service,
            "rollback": self._rollback_service,
            "scale_out": self._scale_out,
            "clear_cache": self._clear_cache,
            "reconnect_db": self._reconnect_db,
            "reroute_traffic": self._reroute_traffic,
        }
        handler = handlers.get(action_name)
        if handler is None:
            return ExecutionResult(
                action_name=action_name,
                success=False,
                dry_run=False,
                details=f"Unknown recovery action: {action_name}",
            )

        try:
            return await handler(app)
        except Exception as exc:  # noqa: BLE001
            logger.exception("Recovery action '%s' raised exception: %s", action_name, exc)
            return ExecutionResult(
                action_name=action_name,
                success=False,
                dry_run=False,
                details=f"Exception during {action_name}: {exc}",
            )

    async def _restart_service(self, app: Application) -> ExecutionResult:
        """Restart the target container via Docker SDK, or invoke local restart hook."""
        def _docker_restart() -> tuple[bool, str]:
            client = self._get_docker_client()
            if client is None:
                return False, "docker_unavailable"
            try:
                container = client.containers.get(app.container_name)
                container.reload()
                status = (container.attrs or {}).get("State", {}).get("Status", "")
                if status in {"exited", "created", "dead"}:
                    container.start()
                    return True, f"Started stopped container {app.container_name}"
                container.restart(timeout=10)
                return True, f"Restarted container {app.container_name}"
            except NotFound:
                return False, f"Container {app.container_name} not found"
            except DockerException as exc:
                return False, f"Docker restart failed: {exc}"

        ok, detail = await asyncio.to_thread(_docker_restart)
        if ok:
            logger.info("Recovery restart_service succeeded: %s", detail)
            return ExecutionResult("restart_service", True, False, detail)

        # Fallback: user-configured custom recovery webhook URL
        webhook_url = getattr(app, "recovery_webhook_url", "") or ""
        if webhook_url:
            try:
                async with httpx.AsyncClient(timeout=5.0) as http:
                    wresp = await http.post(
                        webhook_url,
                        json={
                            "event": "self_heal_recovery",
                            "action": "restart_service",
                            "app_name": app.name,
                            "health_url": app.health_url,
                        },
                    )
                    if 200 <= wresp.status_code < 300:
                        return ExecutionResult(
                            "restart_service",
                            True,
                            False,
                            f"Triggered user recovery webhook ({wresp.status_code})",
                        )
                    return ExecutionResult(
                        "restart_service",
                        False,
                        False,
                        f"Recovery webhook returned HTTP {wresp.status_code}",
                    )
            except httpx.HTTPError as exc:
                return ExecutionResult(
                    "restart_service", False, False, f"Recovery webhook failed: {exc}"
                )

        # Fallback: registered local process restart hook (for non-Docker environments)
        hook = self._local_restart_hooks.get(app.container_name)
        if hook is not None:
            hook_ok = await hook(app)
            return ExecutionResult(
                "restart_service",
                hook_ok,
                False,
                f"Local restart hook executed for {app.container_name}: success={hook_ok}",
            )

        # Fallback: if target is still reachable in simulated chaos state, invoke /chaos/reset
        try:
            async with httpx.AsyncClient(timeout=3.0) as http:
                resp = await http.post(f"{app.base_url.rstrip('/')}/chaos/reset")
                if resp.status_code == 200:
                    return ExecutionResult(
                        "restart_service",
                        True,
                        False,
                        f"Docker unavailable ({detail}); reset target state via /chaos/reset",
                    )
        except httpx.HTTPError:
            pass

        return ExecutionResult("restart_service", False, False, detail)

    async def _rollback_service(self, app: Application) -> ExecutionResult:
        """Roll back container to last_stable_image via Docker SDK."""
        target_image = app.last_stable_image or app.image

        def _docker_rollback() -> tuple[bool, str]:
            client = self._get_docker_client()
            if client is None:
                return False, "docker_unavailable"
            try:
                old = client.containers.get(app.container_name)
                attrs = old.attrs or {}
                env = attrs.get("Config", {}).get("Env", [])
                labels = attrs.get("Config", {}).get("Labels", {})
                networks = list((attrs.get("NetworkSettings", {}).get("Networks") or {}).keys())
                ports = attrs.get("HostConfig", {}).get("PortBindings") or {}

                old.stop(timeout=5)
                old.remove()

                new_container = client.containers.run(
                    target_image,
                    name=app.container_name,
                    detach=True,
                    environment=env,
                    labels=labels,
                    network=networks[0] if networks else None,
                    ports=ports if ports else None,
                    restart_policy={"Name": "unless-stopped"},
                )
                return True, f"Rolled back {app.container_name} to {target_image} (id={new_container.short_id})"
            except Exception as exc:  # noqa: BLE001
                return False, f"Rollback failed: {exc}"

        ok, detail = await asyncio.to_thread(_docker_rollback)
        if ok:
            app.image = target_image
        return ExecutionResult("rollback", ok, False, detail)

    async def _scale_out(self, app: Application) -> ExecutionResult:
        """Spawn a replica container on the Docker network and add it to Nginx upstream."""
        replica_name = f"{app.container_name}-replica-1"

        def _docker_scale() -> tuple[bool, str]:
            client = self._get_docker_client()
            if client is None:
                return False, "docker_unavailable"
            try:
                existing = None
                try:
                    existing = client.containers.get(replica_name)
                except NotFound:
                    pass
                if existing is not None:
                    existing.start()
                    return True, f"Started existing replica {replica_name}"

                primary = client.containers.get(app.container_name)
                attrs = primary.attrs or {}
                env = attrs.get("Config", {}).get("Env", [])
                networks = list((attrs.get("NetworkSettings", {}).get("Networks") or {}).keys())
                image = app.last_stable_image or app.image

                replica = client.containers.run(
                    image,
                    name=replica_name,
                    detach=True,
                    environment=env,
                    network=networks[0] if networks else None,
                    restart_policy={"Name": "unless-stopped"},
                )
                return True, f"Scaled out replica {replica_name} (id={replica.short_id})"
            except Exception as exc:  # noqa: BLE001
                return False, f"Scale-out failed: {exc}"

        ok, detail = await asyncio.to_thread(_docker_scale)
        if ok:
            await self._update_nginx_upstream(add_server=f"{replica_name}:8001")
        return ExecutionResult("scale_out", ok, False, detail)

    async def _clear_cache(self, app: Application) -> ExecutionResult:
        """Flush Redis cache to clear stale or corrupted cached entries."""
        client: aioredis.Redis | None = None
        try:
            client = aioredis.from_url(
                self.settings.redis_url,
                socket_connect_timeout=2.0,
                socket_timeout=2.0,
            )
            await client.flushdb()
            return ExecutionResult(
                "clear_cache", True, False, f"Flushed Redis cache for {app.name}"
            )
        except Exception as exc:  # noqa: BLE001
            return ExecutionResult(
                "clear_cache", False, False, f"Redis flush failed: {exc}"
            )
        finally:
            if client is not None:
                await client.aclose()

    async def _reconnect_db(self, app: Application) -> ExecutionResult:
        """Trigger target application's DB reconnect endpoint."""
        url = f"{app.base_url.rstrip('/')}/admin/reconnect-db"
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                resp = await client.post(url)
                if resp.status_code == 200:
                    return ExecutionResult(
                        "reconnect_db",
                        True,
                        False,
                        f"Reconnected database via {url}",
                    )
                return ExecutionResult(
                    "reconnect_db",
                    False,
                    False,
                    f"DB reconnect returned HTTP {resp.status_code}: {resp.text}",
                )
        except httpx.HTTPError as exc:
            return ExecutionResult(
                "reconnect_db", False, False, f"DB reconnect request failed: {exc}"
            )

    async def _update_nginx_upstream(
        self, promote_standby: bool = False, add_server: str | None = None
    ) -> tuple[bool, str]:
        """Rewrite Nginx upstream.conf and reload Nginx via Docker SDK."""
        conf_path = self.settings.nginx_upstream_conf_path
        if not os.path.exists(conf_path):
            return False, f"Nginx upstream config not found at {conf_path}"

        with open(conf_path, "r", encoding="utf-8") as fp:
            content = fp.read()

        if promote_standby:
            new_upstream = (
                "upstream target_backend {\n"
                "    server target-app-standby:8001 max_fails=2 fail_timeout=5s;\n"
                "    server target-app-primary:8001 backup;\n"
                "}"
            )
            content = re.sub(
                r"upstream\s+target_backend\s*\{[^}]*\}",
                new_upstream,
                content,
                count=1,
            )
        elif add_server and add_server not in content:
            content = re.sub(
                r"(upstream\s+target_backend\s*\{[^}]*)(})",
                rf"\1    server {add_server} max_fails=2 fail_timeout=5s;\n\2",
                content,
                count=1,
            )

        with open(conf_path, "w", encoding="utf-8") as fp:
            fp.write(content)

        def _reload_nginx() -> tuple[bool, str]:
            client = self._get_docker_client()
            if client is None:
                return True, f"Updated {conf_path} (Nginx container reload skipped: Docker absent)"
            try:
                nginx = client.containers.get(self.settings.nginx_container_name)
                exit_code, output = nginx.exec_run("nginx -s reload")
                if exit_code == 0:
                    return True, f"Updated {conf_path} and reloaded {self.settings.nginx_container_name}"
                return False, f"Nginx reload failed ({exit_code}): {output.decode('utf-8', 'replace')}"
            except Exception as exc:  # noqa: BLE001
                return False, f"Nginx reload error: {exc}"

        return await asyncio.to_thread(_reload_nginx)

    async def _reroute_traffic(self, app: Application) -> ExecutionResult:
        """Promote standby upstream in Nginx and reload Nginx."""
        ok, detail = await self._update_nginx_upstream(promote_standby=True)
        return ExecutionResult("reroute_traffic", ok, False, detail)
