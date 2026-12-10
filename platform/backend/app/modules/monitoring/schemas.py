"""Schemas for Monitoring Module."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ContainerTelemetry(BaseModel):
    """Container metrics and logs gathered from Docker SDK or local fallback."""

    status: str = "unknown"
    cpu_percent: float = 0.0
    memory_percent: float = 0.0
    memory_usage_mb: float = 0.0
    image: str = ""
    restart_count: int = 0
    recent_logs: list[str] = Field(default_factory=list)
    source: str = "fallback"


class MetricSnapshot(BaseModel):
    """Unified telemetry snapshot captured during a single monitoring cycle."""

    app_id: int
    app_name: str
    timestamp: datetime
    health_ok: bool
    status_code: int
    response_time_ms: float
    cpu_percent: float
    memory_percent: float
    disk_percent: float
    error_rate: float
    db_connected: bool
    container_status: str
    recent_logs: list[str] = Field(default_factory=list)
    raw_meta: dict[str, Any] = Field(default_factory=dict)
