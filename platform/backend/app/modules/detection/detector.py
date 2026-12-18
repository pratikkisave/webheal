"""Fault Detection Module: DB threshold rules, rolling z-score, and IsolationForest."""

from __future__ import annotations

import logging
from typing import Any

import numpy as np
import pandas as pd
from prometheus_client import Counter
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.detection.schemas import FaultEvent
from app.modules.knowledge.models import MetricSample, ThresholdRule
from app.modules.monitoring.schemas import MetricSnapshot

logger = logging.getLogger("selfheal.detection")

FAULTS_DETECTED_TOTAL = Counter(
    "platform_faults_detected_total",
    "Total fault events detected",
    ["app_name", "fault_type", "source", "severity"],
)

METRIC_TO_FAULT_TYPE: dict[str, str] = {
    "cpu_percent": "high_cpu",
    "memory_percent": "high_memory",
    "error_rate": "high_error_rate",
    "response_time_ms": "high_latency",
    "health_ok": "health_check_failed",
    "db_connected": "database_disconnected",
    "disk_percent": "high_disk",
}

ZSCORE_MIN_FLOORS: dict[str, float] = {
    "cpu_percent": 2.0,
    "response_time_ms": 25.0,
    "error_rate": 0.01,
}


class FaultDetector:
    """Evaluates threshold rules and statistical/ML anomaly detection on metric snapshots."""

    def __init__(
        self,
        zscore_window: int = 30,
        zscore_min_samples: int = 8,
        zscore_threshold: float = 3.0,
        isoforest_window: int = 60,
        isoforest_min_samples: int = 15,
        isoforest_contamination: float = 0.05,
    ) -> None:
        self.zscore_window = zscore_window
        self.zscore_min_samples = zscore_min_samples
        self.zscore_threshold = zscore_threshold
        self.isoforest_window = isoforest_window
        self.isoforest_min_samples = isoforest_min_samples
        self.isoforest_contamination = isoforest_contamination
        self._consecutive_breaches: dict[tuple[int, int], int] = {}

    @staticmethod
    def _extract_metric_value(snapshot: MetricSnapshot, metric_name: str) -> float | None:
        """Extract numeric value for a metric name from a snapshot."""
        mapping: dict[str, float] = {
            "cpu_percent": float(snapshot.cpu_percent),
            "memory_percent": float(snapshot.memory_percent),
            "disk_percent": float(snapshot.disk_percent),
            "error_rate": float(snapshot.error_rate),
            "response_time_ms": float(snapshot.response_time_ms),
            "health_ok": 1.0 if snapshot.health_ok else 0.0,
            "db_connected": 1.0 if snapshot.db_connected else 0.0,
        }
        return mapping.get(metric_name)

    @staticmethod
    def _compare(value: float, operator: str, threshold: float) -> bool:
        """Evaluate threshold comparison operator."""
        ops = {
            "gt": value > threshold,
            "gte": value >= threshold,
            "lt": value < threshold,
            "lte": value <= threshold,
            "eq": abs(value - threshold) < 1e-6,
        }
        return ops.get(operator, False)

    async def evaluate_thresholds(
        self, session: AsyncSession, snapshot: MetricSnapshot
    ) -> list[FaultEvent]:
        """Evaluate all enabled DB threshold rules for the snapshot's application."""
        rules = (
            await session.execute(
                select(ThresholdRule).where(
                    ThresholdRule.app_id == snapshot.app_id,
                    ThresholdRule.enabled.is_(True),
                )
            )
        ).scalars().all()

        events: list[FaultEvent] = []
        for rule in rules:
            val = self._extract_metric_value(snapshot, rule.metric_name)
            if val is None:
                continue

            key = (snapshot.app_id, rule.id)
            if self._compare(val, rule.operator, rule.threshold_value):
                count = self._consecutive_breaches.get(key, 0) + 1
                self._consecutive_breaches[key] = count
                if count >= max(1, rule.consecutive_required):
                    fault_type = METRIC_TO_FAULT_TYPE.get(
                        rule.metric_name, f"{rule.metric_name}_breach"
                    )
                    event = FaultEvent(
                        app_id=snapshot.app_id,
                        app_name=snapshot.app_name,
                        fault_type=fault_type,
                        severity=rule.severity,
                        source="threshold",
                        timestamp=snapshot.timestamp,
                        message=(
                            f"Rule breach: {rule.metric_name}={val} "
                            f"({rule.operator} {rule.threshold_value}) "
                            f"for {count} consecutive check(s)"
                        ),
                        evidence={
                            "rule_id": rule.id,
                            "metric": rule.metric_name,
                            "value": val,
                            "operator": rule.operator,
                            "threshold": rule.threshold_value,
                            "consecutive_count": count,
                            "status_code": snapshot.status_code,
                            "container_status": snapshot.container_status,
                        },
                        recent_logs=snapshot.recent_logs,
                    )
                    events.append(event)
            else:
                self._consecutive_breaches[key] = 0

        return events

    def detect_zscore_anomalies(
        self, snapshot: MetricSnapshot, history: list[MetricSample]
    ) -> list[FaultEvent]:
        """Run rolling z-score anomaly detection on CPU, latency, and error rate."""
        if len(history) < self.zscore_min_samples:
            return []

        events: list[FaultEvent] = []
        # History is oldest -> newest (excluding or up to before current)
        window = history[-self.zscore_window :]

        for metric_name in ("cpu_percent", "response_time_ms", "error_rate"):
            baseline_vals = np.array(
                [float(getattr(item, metric_name)) for item in window], dtype=float
            )
            current_val = self._extract_metric_value(snapshot, metric_name)
            if current_val is None or len(baseline_vals) < self.zscore_min_samples:
                continue

            mean = float(np.mean(baseline_vals))
            std = float(np.std(baseline_vals))
            floor = ZSCORE_MIN_FLOORS.get(metric_name, 1e-3)
            effective_std = max(std, floor)
            z_score = (current_val - mean) / effective_std

            if z_score >= self.zscore_threshold:
                fault_type = METRIC_TO_FAULT_TYPE.get(metric_name, "statistical_anomaly")
                events.append(
                    FaultEvent(
                        app_id=snapshot.app_id,
                        app_name=snapshot.app_name,
                        fault_type=fault_type,
                        severity="MEDIUM" if z_score < 5.0 else "HIGH",
                        source="z_score",
                        timestamp=snapshot.timestamp,
                        message=(
                            f"Z-score anomaly on {metric_name}: value={current_val:.3f}, "
                            f"baseline_mean={mean:.3f}, z={z_score:.2f}"
                        ),
                        evidence={
                            "metric": metric_name,
                            "value": current_val,
                            "baseline_mean": round(mean, 4),
                            "baseline_std": round(std, 4),
                            "z_score": round(z_score, 2),
                            "window_size": len(baseline_vals),
                        },
                        recent_logs=snapshot.recent_logs,
                    )
                )
        return events

    def detect_isolation_forest_anomaly(
        self, snapshot: MetricSnapshot, history: list[MetricSample]
    ) -> list[FaultEvent]:
        """Run multivariate IsolationForest anomaly detection over recent telemetry."""
        if len(history) < self.isoforest_min_samples:
            return []

        window = history[-self.isoforest_window :]
        cols = ["cpu_percent", "memory_percent", "response_time_ms", "error_rate"]
        df = pd.DataFrame(
            [{col: float(getattr(item, col)) for col in cols} for item in window]
        )

        # Avoid degenerate model fit if all columns are strictly constant
        if float(df.std().sum()) < 1e-6:
            # Add tiny deterministic jitter so IsolationForest can score outliers cleanly
            rng = np.random.default_rng(42)
            df = df + rng.normal(0.0, 1e-4, size=df.shape)

        current_df = pd.DataFrame(
            [
                {
                    "cpu_percent": float(snapshot.cpu_percent),
                    "memory_percent": float(snapshot.memory_percent),
                    "response_time_ms": float(snapshot.response_time_ms),
                    "error_rate": float(snapshot.error_rate),
                }
            ]
        )

        # Standardize features across the sliding window + current point so scale differences
        # (e.g. response_time_ms vs error_rate) don't skew isolation trees, and include current
        # in the window so out-of-range spikes are isolated at shallow tree depth.
        from sklearn.ensemble import IsolationForest

        combined = pd.concat([df, current_df], ignore_index=True)
        stds = combined.std().replace(0.0, 1.0)
        scaled = (combined - combined.mean()) / stds

        model = IsolationForest(
            contamination=self.isoforest_contamination,
            random_state=42,
            n_estimators=100,
        )
        preds = model.fit_predict(scaled)
        scores = model.decision_function(scaled)

        pred = int(preds[-1])
        score = float(scores[-1])

        if pred != -1:
            return []

        medians = df.median().to_dict()
        elevated = {
            col: {
                "current": round(float(current_df.iloc[0][col]), 4),
                "baseline_median": round(float(medians[col]), 4),
            }
            for col in cols
            if float(current_df.iloc[0][col]) > float(medians[col]) * 1.25 + 0.01
        }
        if not elevated:
            return []

        return [
            FaultEvent(
                app_id=snapshot.app_id,
                app_name=snapshot.app_name,
                fault_type="multivariate_anomaly",
                severity="HIGH" if score < -0.1 else "MEDIUM",
                source="isolation_forest",
                timestamp=snapshot.timestamp,
                message=(
                    f"IsolationForest multivariate anomaly detected (score={score:.4f}) "
                    f"across {list(elevated.keys())}"
                ),
                evidence={
                    "anomaly_score": round(score, 4),
                    "elevated_features": elevated,
                    "training_samples": len(df),
                },
                recent_logs=snapshot.recent_logs,
            )
        ]

    async def analyze(
        self, session: AsyncSession, snapshot: MetricSnapshot
    ) -> list[FaultEvent]:
        """Run threshold evaluation + z-score + IsolationForest and return FaultEvents."""
        threshold_events = await self.evaluate_thresholds(session, snapshot)

        # Fetch historical samples excluding the latest sample just persisted (by timestamp < snapshot)
        rows = (
            await session.execute(
                select(MetricSample)
                .where(
                    MetricSample.app_id == snapshot.app_id,
                    MetricSample.timestamp < snapshot.timestamp,
                )
                .order_by(desc(MetricSample.timestamp))
                .limit(max(self.zscore_window, self.isoforest_window))
            )
        ).scalars().all()
        history = list(reversed(rows))

        zscore_events = self.detect_zscore_anomalies(snapshot, history)
        isoforest_events = self.detect_isolation_forest_anomaly(snapshot, history)

        all_events = threshold_events + zscore_events + isoforest_events
        for event in all_events:
            FAULTS_DETECTED_TOTAL.labels(
                app_name=event.app_name,
                fault_type=event.fault_type,
                source=event.source,
                severity=event.severity,
            ).inc()
            logger.warning(
                "Fault detected [%s/%s] %s: %s",
                event.app_name,
                event.source,
                event.fault_type,
                event.message,
            )
        return all_events
