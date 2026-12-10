# System Architecture — Web Application Self-Healing Platform

## 1. High-Level Topology & MAPE-K Loop

The platform operates alongside monitored target web applications and executes a continuous, resilient asynchronous **MAPE-K** (Monitor, Analyze, Plan, Execute over a shared Knowledge base) control loop.

```mermaid
flowchart TD
    Users["Clients / Load Generator (Locust)"] --> Nginx["Nginx Reverse Proxy (:8080)"]
    Nginx --> Primary["Target App Primary (:8001)"]
    Nginx -. "backup / failover" .-> Standby["Target App Standby (:8002)"]

    Primary --> PG["PostgreSQL 15 (:5432)"]
    Primary --> Redis["Redis 7 (:6379)"]
    Standby --> PG
    Standby --> Redis

    subgraph Platform["Self-Healing Platform Backend (:8000)"]
        Monitor["1. Monitor Module (HTTP, Docker SDK, Prometheus)"]
        Analyze["2. Fault Detection (Thresholds, Z-Score, IsolationForest)"]
        Diagnose["3. Root-Cause Diagnosis (6 Fault Classes)"]
        Plan["4. Policy Engine (Preferred Actions, Cooldowns)"]
        Execute["5. Recovery Executor (Docker, Redis, DB, Nginx)"]
        Verify["6. Verification Module (Health Window + MTTR)"]
        Knowledge["Knowledge Base (PostgreSQL + Analytics)"]
        Alerts["Alerts & WebSocket (/ws/live, SMTP, Slack, Telegram)"]

        Monitor --> Analyze
        Analyze --> Diagnose
        Diagnose --> Plan
        Plan --> Execute
        Execute --> Verify
        Monitor <--> Knowledge
        Analyze <--> Knowledge
        Plan <--> Knowledge
        Verify <--> Knowledge
        Verify --> Alerts
    end

    Monitor -- "HTTP /health, /info" --> Primary
    Monitor -- "Docker socket stats & logs" --> Primary
    Execute -- "Restart / Rollback / Scale Out" --> Primary
    Execute -- "FLUSHDB" --> Redis
    Execute -- "Rewrite upstream & reload" --> Nginx

    Dashboard["React + Chart.js Dashboard (:5173)"] <--> |"REST + JWT + WS /ws/live"| Platform
```

## 2. Autonomous Incident Lifecycle Sequence

```mermaid
sequenceDiagram
    participant Target as "Target App / Container"
    participant Mon as "Monitoring Module"
    participant Det as "Fault Detector"
    participant Diag as "Root-Cause Diagnoser"
    participant Rec as "Policy & Recovery Executor"
    participant Ver as "Verification Module"
    participant KB as "Knowledge Base (DB)"
    participant UI as "Dashboard & Alerts"

    Mon->>Target: Probe /health, /info + Docker stats & logs
    Mon->>KB: Store MetricSample & update Prometheus gauges
    Mon->>Det: Pass MetricSnapshot
    Det->>KB: Load ThresholdRules & recent history
    Det-->>Diag: Emit FaultEvent (threshold / z-score / IsolationForest)
    Diag-->>KB: Create Incident (MTTD recorded, status=OPEN)
    Diag->>UI: Broadcast fault_detected + send notifications
    Rec->>KB: Query RecoveryPolicy + preferred action success ranking
    Rec->>Target: Execute action (restart / rollback / scale / cache / DB / Nginx)
    Rec->>KB: Record RecoveryActionLog
    Ver->>Target: Poll /health over verification window
    alt Healthy within window
        Ver->>KB: Mark Incident RESOLVED + record MTTR
        Ver->>UI: Broadcast incident_resolved + send resolution alert
    else Exhausted max attempts
        Ver->>KB: Mark Incident ESCALATED
        Ver->>UI: Broadcast incident_escalated + alert administrator
    end
```

## 3. Root-Cause Classification Rules

| Fault Class | Primary Signals | Default Ordered Policy Actions |
|---|---|---|
| `bad_deployment` | Health/error failure + `image != last_stable_image` | `rollback` → `reroute_traffic` → `restart_service` |
| `crash` | Container `exited`/`dead`/`not_found` or connection refused | `restart_service` → `reroute_traffic` → `rollback` |
| `db_failure` | `db_connected == false` or PostgreSQL error logs | `reconnect_db` → `restart_service` → `reroute_traffic` |
| `memory_leak` | Rising memory trend + >90% or `OutOfMemory` log | `restart_service` → `scale_out` → `reroute_traffic` |
| `hang` | Probe timeout or response latency >2000ms while running | `restart_service` → `clear_cache` → `reroute_traffic` |
| `overload` | High CPU (>85%), high error rate (>5%), or ML anomaly | `scale_out` → `clear_cache` → `reroute_traffic` |
