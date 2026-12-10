# Fault-Injection & Self-Healing Experiment Report

- **Executed At (UTC)**: 2026-12-09T17:28:37.694919+00:00
- **Target Service**: `target-app` (`http://127.0.0.1:18011`, 256 MB simulated container memory budget)
- **Load Generator**: Locust headless (`20` concurrent users)

## 1. Overall Measured Reliability Metrics

| Metric | Measured Value |
|---|---|
| **Availability %** | 81.25% |
| **Total Incidents** | 5 |
| **Auto-Recovered %** | 100.0% (5/5) |
| **Average MTTD** | 0.045s |
| **Average MTTR** | 2.097s |
| **Baseline Manual MTTR (ref)** | 300.0s |

## 2. Per-Scenario Fault-Injection Results

| Scenario | Diagnosed Fault | Confidence | Recovery Action(s) | Outcome | MTTD (s) | MTTR (s) |
|---|---|---|---|---|---|---|
| 1. Process Crash (/chaos/crash) | `crash` | 0.97 | restart_service (ok) | **RESOLVED** | 0.028 | 2.238 |
| 2. Memory Leak (/chaos/memory-leak 240MB) | `memory_leak` | 0.94 | restart_service (ok) | **RESOLVED** | 0.065 | 2.194 |
| 3. Database Failure (/chaos/db-disconnect) | `db_failure` | 0.96 | reconnect_db (ok) | **RESOLVED** | 0.051 | 1.057 |
| 4. Service Hang (/chaos/hang 3.5s) | `hang` | 0.91 | restart_service (ok) | **RESOLVED** | 0.057 | 2.131 |
| 5. Heavy Traffic + Overload (/chaos/error-rate + Locust) | `overload` | 0.82 | scale_out (fallback), restart_service (ok) | **RESOLVED** | 0.024 | 2.864 |

## 3. Locust Load-Test Measurements (Heavy Traffic Scenario)

| Phase | Requests | Failures | Error Rate % | Throughput (RPS) | Avg Latency (ms) |
|---|---|---|---|---|---|
| Baseline (Healthy) | 309 | 0 | 0.0% | 73.79 | 4.8 |
| During Fault (`error_rate=0.5`) | 474 | 145 | 30.59% | 108.47 | 5.76 |
| Post Auto-Recovery | 483 | 0 | 0.0% | 111.76 | 5.74 |

## 4. Recovery Action Effectiveness

| Action | Attempts | Verified Healthy | Success Rate % |
|---|---|---|---|
| `reconnect_db` | 1 | 1 | 100.0% |
| `restart_service` | 4 | 4 | 100.0% |
| `scale_out` | 1 | 0 | 0.0% |
