"""Schemas for Root-Cause Diagnosis Module."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class DiagnosisResult(BaseModel):
    """Output of the rule-based root-cause classifier."""

    app_id: int
    app_name: str
    fault_type: str  # crash | hang | memory_leak | overload | db_failure | bad_deployment
    confidence: float
    severity: str
    diagnosed_at: datetime
    summary: str
    evidence: dict[str, Any] = Field(default_factory=dict)
