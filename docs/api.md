# REST & WebSocket API Reference

Base URL: `http://localhost:8000` (interactive OpenAPI docs at `/docs`).

## 1. Authentication & Health (Public)

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Service identity and status |
| `GET` | `/health` | Backend and database connectivity check |
| `GET` | `/metrics` | Prometheus metrics scrape endpoint |
| `POST` | `/api/auth/register` | Register a new `viewer` account (`{email, password, full_name}`) |
| `POST` | `/api/auth/login` | Obtain JWT bearer token (`{email, password}`) |
| `WS` | `/ws/live` | Live WebSocket stream (`fault_detected`, `incident_resolved`, `incident_escalated`, `metrics_updated`) |

All `/api/*` endpoints below require `Authorization: Bearer <token>`. Role restrictions are noted (`admin` vs `viewer`+`admin`).

## 2. Applications & Telemetry

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/api/auth/me` | Any | Current authenticated user profile |
| `GET` | `/api/apps` | Any | List monitored apps with latest telemetry & availability % |
| `POST` | `/api/apps` | Admin | Register a new target app and seed default threshold rules |
| `DELETE` | `/api/apps/{app_id}` | Admin | Remove a monitored app |
| `GET` | `/api/apps/{app_id}/metrics?limit=60` | Any | Time-series telemetry samples |
| `POST` | `/api/apps/{app_id}/collect` | Admin | Trigger immediate monitoring + detection cycle |
| `POST` | `/api/apps/{app_id}/actions/{action_name}?dry_run=false` | Admin | Manually execute `restart_service`, `rollback`, `scale_out`, `clear_cache`, `reconnect_db`, or `reroute_traffic` |

## 3. Incidents & Recovery History

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/api/incidents` | Any | List incidents (query params: `status`, `fault_type`, `app_id`, `limit`) |
| `GET` | `/api/incidents/{incident_id}` | Any | Full incident detail with `DETECT -> DIAGNOSE -> EXECUTE -> VERIFY` timeline & evidence |
| `GET` | `/api/recovery/history` | Any | Chronological recovery action execution log |
| `GET` | `/api/recovery/stats` | Any | Per-action verification success rate statistics |

## 4. Rules, Policies, Reports & Alerts

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/api/rules` | Any | List threshold rules (optional `app_id`) |
| `POST` | `/api/rules` | Admin | Create threshold rule |
| `PATCH` | `/api/rules/{rule_id}` | Admin | Enable/disable or modify threshold & consecutive checks |
| `DELETE` | `/api/rules/{rule_id}` | Admin | Delete threshold rule |
| `GET` | `/api/policies` | Any | List `fault_type -> ordered actions` policies |
| `PUT` | `/api/policies/{fault_type}` | Admin | Update policy actions, cooldown, max attempts, enabled |
| `GET` | `/api/reports/summary` | Any | Global & per-app availability %, avg MTTD/MTTR, % auto-recovered, manual vs auto comparison |
| `GET` | `/api/alerts/notifications` | Any | Notification delivery history |
| `GET` | `/api/alerts/settings` | Any | Current Email / Slack / Telegram notification settings |
| `PUT` | `/api/alerts/settings` | Admin | Update notification channels & triggers |
| `POST` | `/api/alerts/test` | Admin | Send a test notification across enabled channels |

## 5. Orchestrator Control

| Method | Path | Role | Description |
|---|---|---|---|
| `GET` | `/api/orchestrator/status` | Any | Loop state (`running`, `cycles_completed`, `last_error`, `dry_run_mode`) |
| `POST` | `/api/orchestrator/tick` | Admin | Run one synchronous MAPE-K cycle across all active apps |
| `POST` | `/api/orchestrator/start` | Admin | Start background MAPE-K loop |
| `POST` | `/api/orchestrator/stop` | Admin | Stop background MAPE-K loop |
