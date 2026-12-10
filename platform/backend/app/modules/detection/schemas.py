"""Schemas for Fault Detection Module."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class FaultEvent(BaseModel):
    """Structured fault event emitted by threshold or anomaly detection."""

    app_id: int
    app_name: str
    fault_type: str
    severity: str
    source: str  # threshold | z_score | isolation_forest
    timestamp: datetime
    message: str
    evidence: dict[str, Any] = Field(default_factory=dict)
    recent_logs: list[str] = Field(default_factory=list)
