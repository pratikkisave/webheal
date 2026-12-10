"""Locust load-testing script for generating realistic and spike HTTP traffic against target-app."""

from __future__ import annotations

from locust import HttpUser, between, task


class TargetAppUser(HttpUser):
    """Simulated web user hitting application root, health, and info endpoints."""

    wait_time = between(0.05, 0.25)

    @task(6)
    def hit_root(self) -> None:
        """Request primary application endpoint."""
        with self.client.get("/", catch_response=True) as resp:
            if resp.status_code >= 500:
                resp.failure(f"HTTP {resp.status_code}")

    @task(3)
    def hit_health(self) -> None:
        """Request health check endpoint."""
        with self.client.get("/health", catch_response=True) as resp:
            if resp.status_code >= 500:
                resp.failure(f"Health HTTP {resp.status_code}")

    @task(1)
    def hit_info(self) -> None:
        """Request service diagnostics info."""
        self.client.get("/info")
