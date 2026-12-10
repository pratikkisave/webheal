"""Deep URL health probe: HTTP, DNS, TLS certificate, latency breakdown, and endpoint discovery."""

from __future__ import annotations

import asyncio
import logging
import socket
import ssl
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field

logger = logging.getLogger("selfheal.url_probe")

CANDIDATE_HEALTH_PATHS = ("/health", "/healthz", "/ready", "/api/health", "/")


class UrlHealthReport(BaseModel):
    """Structured pre-flight health diagnostic report for a web application URL."""

    input_url: str
    normalized_base_url: str
    discovered_health_url: str
    status: str  # UP | DEGRADED | DOWN
    health_score: int  # 0 - 100
    http_status_code: int
    response_time_ms: float
    dns_time_ms: float
    tls_valid: bool | None = None
    tls_days_remaining: int | None = None
    tls_issuer: str | None = None
    db_connected: bool | None = None
    server_header: str = ""
    health_payload: dict[str, Any] = Field(default_factory=dict)
    issues: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    checked_at: datetime


class WebUrlHealthInspector:
    """Performs multi-signal health verification on arbitrary HTTP/HTTPS web application URLs."""

    def __init__(self, timeout_seconds: float = 5.0) -> None:
        self.timeout_seconds = timeout_seconds

    @staticmethod
    def validate_url(raw_url: str) -> tuple[str, str, str | None]:
        """Validate and normalize URL into (base_url, explicit_path, hostname)."""
        cleaned = raw_url.strip()
        if "://" not in cleaned:
            cleaned = f"http://{cleaned}"
        parsed = urlparse(cleaned)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
            raise ValueError("URL must be a valid http:// or https:// web address")
        base_url = f"{parsed.scheme}://{parsed.netloc}"
        return base_url, parsed.path or "/", parsed.hostname

    @staticmethod
    def _measure_dns_sync(hostname: str, port: int) -> tuple[float, str | None]:
        """Measure DNS resolution latency in milliseconds."""
        start = time.perf_counter()
        try:
            socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
            return round((time.perf_counter() - start) * 1000.0, 2), None
        except OSError as exc:
            return round((time.perf_counter() - start) * 1000.0, 2), str(exc)

    @staticmethod
    def _inspect_tls_sync(hostname: str, port: int) -> tuple[bool, int | None, str | None, str | None]:
        """Inspect HTTPS TLS certificate validity and remaining days."""
        ctx = ssl.create_default_context()
        try:
            with socket.create_connection((hostname, port), timeout=3.0) as sock:
                with ctx.wrap_socket(sock, server_hostname=hostname) as ssock:
                    cert = ssock.getpeercert()
                    not_after = cert.get("notAfter")
                    days_left: int | None = None
                    if not_after:
                        exp_dt = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(
                            tzinfo=timezone.utc
                        )
                        days_left = (exp_dt - datetime.now(timezone.utc)).days
                    issuer_parts = dict(x[0] for x in cert.get("issuer", ()))
                    issuer = issuer_parts.get("organizationName") or issuer_parts.get("commonName")
                    valid = days_left is None or days_left > 0
                    return valid, days_left, issuer, None
        except Exception as exc:  # noqa: BLE001
            return False, None, None, str(exc)

    async def inspect_url(self, raw_url: str) -> UrlHealthReport:
        """Probe a web application URL, auto-discover its health endpoint, and score health."""
        base_url, explicit_path, hostname = self.validate_url(raw_url)
        parsed = urlparse(base_url)
        port = parsed.port or (443 if parsed.scheme == "https" else 80)

        dns_ms, dns_err = await asyncio.to_thread(self._measure_dns_sync, hostname or "", port)

        tls_valid: bool | None = None
        tls_days: int | None = None
        tls_issuer: str | None = None
        issues: list[str] = []
        recommendations: list[str] = []

        if dns_err:
            issues.append(f"DNS resolution failed: {dns_err}")

        if parsed.scheme == "https" and not dns_err:
            tls_valid, tls_days, tls_issuer, tls_err = await asyncio.to_thread(
                self._inspect_tls_sync, hostname or "", port
            )
            if not tls_valid:
                issues.append(f"TLS certificate check failed: {tls_err or 'expired'}")
                recommendations.append("Renew or fix the HTTPS TLS certificate before routing traffic.")
            elif tls_days is not None and tls_days < 14:
                issues.append(f"TLS certificate expires soon ({tls_days} day(s) remaining)")
                recommendations.append("Schedule automated TLS certificate renewal (e.g. Certbot/ACME).")

        candidate_paths = (
            [explicit_path]
            if explicit_path not in {"", "/"}
            else list(CANDIDATE_HEALTH_PATHS)
        )

        discovered_url = f"{base_url}{candidate_paths[0]}"
        best_status_code = 0
        best_rt_ms = 0.0
        best_payload: dict[str, Any] = {}
        server_header = ""
        db_connected: bool | None = None
        probe_error: str | None = None

        async with httpx.AsyncClient(
            timeout=self.timeout_seconds, follow_redirects=True
        ) as client:
            for idx, path in enumerate(candidate_paths):
                candidate = f"{base_url}{path}"
                start = time.perf_counter()
                try:
                    resp = await client.get(candidate)
                    rt_ms = round((time.perf_counter() - start) * 1000.0, 2)
                    if idx == 0 or (resp.status_code == 200 and best_status_code != 200):
                        discovered_url = str(resp.url)
                        best_status_code = resp.status_code
                        best_rt_ms = rt_ms
                        server_header = resp.headers.get("server", "")
                        try:
                            body = resp.json()
                            if isinstance(body, dict):
                                best_payload = body
                                if "db" in body:
                                    db_connected = body["db"] == "connected"
                        except ValueError:
                            best_payload = {}
                    if resp.status_code == 200:
                        break
                except httpx.TimeoutException:
                    best_rt_ms = round((time.perf_counter() - start) * 1000.0, 2)
                    probe_error = f"Timed out after {self.timeout_seconds:.1f}s probing {candidate}"
                except httpx.HTTPError as exc:
                    best_rt_ms = round((time.perf_counter() - start) * 1000.0, 2)
                    probe_error = f"Connection error probing {candidate}: {exc}"

        if best_status_code == 0 and probe_error:
            issues.append(probe_error)
            recommendations.append("Verify the target service is running, listening on the port, and reachable.")
        elif best_status_code >= 500:
            issues.append(f"Health endpoint returned server error HTTP {best_status_code}")
            recommendations.append("Inspect target application logs and database connectivity.")
        elif best_status_code >= 400:
            issues.append(f"Endpoint returned HTTP {best_status_code}")
            recommendations.append("Verify the health check path (e.g. /health or /healthz).")

        if db_connected is False:
            issues.append("Target application reports database disconnected")
            recommendations.append("Trigger DB reconnect or verify PostgreSQL credentials and network.")

        if best_rt_ms > 2000.0:
            issues.append(f"High response latency ({best_rt_ms}ms > 2000ms)")
            recommendations.append("Check CPU saturation, slow downstream queries, or hang conditions.")
        elif best_rt_ms > 500.0:
            issues.append(f"Elevated response latency ({best_rt_ms}ms)")

        # Compute 0 - 100 health score
        score = 100
        if best_status_code == 0 or best_status_code >= 500:
            score -= 65
        elif best_status_code >= 400:
            score -= 35
        if db_connected is False:
            score -= 25
        if best_rt_ms > 2000.0:
            score -= 20
        elif best_rt_ms > 500.0:
            score -= 10
        if tls_valid is False:
            score -= 25
        elif tls_days is not None and tls_days < 14:
            score -= 10
        if dns_err:
            score -= 30
        score = max(0, min(100, score))

        if best_status_code == 0 or best_status_code >= 500 or score < 50:
            status_label = "DOWN"
        elif issues or score < 85:
            status_label = "DEGRADED"
        else:
            status_label = "UP"
            recommendations.append("Service passed all pre-flight checks and is ready for autonomous monitoring.")

        return UrlHealthReport(
            input_url=raw_url,
            normalized_base_url=base_url,
            discovered_health_url=discovered_url,
            status=status_label,
            health_score=score,
            http_status_code=best_status_code,
            response_time_ms=best_rt_ms,
            dns_time_ms=dns_ms,
            tls_valid=tls_valid,
            tls_days_remaining=tls_days,
            tls_issuer=tls_issuer,
            db_connected=db_connected,
            server_header=server_header,
            health_payload=best_payload,
            issues=issues,
            recommendations=recommendations,
            checked_at=datetime.now(timezone.utc),
        )
