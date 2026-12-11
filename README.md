# Web Application Self-Healing Platform

An autonomous **MAPE-K** (Monitor, Analyze, Plan, Execute over a shared Knowledge base) self-healing platform for web applications. It continuously monitors target services in real time over WebSockets, detects threshold breaches and statistical/ML anomalies, diagnoses root causes, triggers automated recovery actions, verifies restoration, and provides both an **Enterprise Admin Operations Control Plane** and a **Multi-User Portal**.

---

## Localhost Links (Local Dev & Docker)

| Service / Endpoint | Localhost Link (`127.0.0.1`) | Alias (`localhost`) | Purpose |
| --- | --- | --- | --- |
| **React Dashboard (Frontend)** | http://127.0.0.1:5173/ | http://localhost:5173/ | Main UI (User Portal & Admin Ops Console) |
| **User — Check Web App** | http://127.0.0.1:5173/ | http://localhost:5173/ | Instant DNS / TLS / Latency / Health probe |
| **User — 24/7 Monitor** | http://127.0.0.1:5173/monitor | http://localhost:5173/monitor | Continuous monitoring, OTP app delete & webhooks |
| **User — Reports & Alerts** | http://127.0.0.1:5173/user-reports | http://localhost:5173/user-reports | Personal SLA metrics & Email/Slack/Telegram alerts |
| **User — Plans & Billing** | http://127.0.0.1:5173/upgrade | http://localhost:5173/upgrade | Starter / Pro / Enterprise subscription plans |
| **User — Settings** | http://127.0.0.1:5173/settings | http://localhost:5173/settings | Profile, Password, OTP/Alerts & Preferences |
| **Admin — Overview** | http://127.0.0.1:5173/ | http://localhost:5173/ | Fleet telemetry, MAPE-K control loop & `Ctrl+K` palette |
| **Admin — Users & Plans** | http://127.0.0.1:5173/users | http://localhost:5173/users | Subscriber tiers, revenue & user monitoring history |
| **Admin — User URL Checks** | http://127.0.0.1:5173/checks | http://localhost:5173/checks | Live audit of user URL health checks |
| **Admin — Incidents** | http://127.0.0.1:5173/incidents | http://localhost:5173/incidents | Incident timeline drawer & AI escalation |
| **Backend API (FastAPI)** | http://127.0.0.1:8000 | http://localhost:8000 | REST API server |
| **Swagger API Docs** | http://127.0.0.1:8000/docs | http://localhost:8000/docs | Interactive OpenAPI documentation |
| **Backend Health Check** | http://127.0.0.1:8000/health | http://localhost:8000/health | API + PostgreSQL/Supabase connectivity status |
| **Prometheus Metrics** | http://127.0.0.1:8000/metrics | http://localhost:8000/metrics | Live Prometheus scrape endpoint |
| **WebSocket Live Stream** | `ws://127.0.0.1:8000/ws/live` | `ws://localhost:8000/ws/live` | Real-time telemetry & incident push stream |
| **Sample Target App** | http://127.0.0.1:8001/health | http://localhost:8001/health | Sample monitored FastAPI app with `/chaos/*` endpoints |
| **Nginx Reverse Proxy** | http://127.0.0.1:8080/health | http://localhost:8080/health | Load-balanced upstream (Docker Compose) |

---

## Project Structure

```text
self-healing-platform/
├── .github/
│   └── workflows/
│       └── ci.yml                       # GitHub Actions CI (PyTest + Vitest + Build)
├── .env.example                         # Environment configuration template
├── .gitignore
├── docker-compose.yml                   # Full multi-container stack
├── README.md
├── docs/
│   ├── api.md                           # REST & WebSocket endpoint reference
│   ├── architecture.md                  # System & Mermaid MAPE-K architecture diagram
│   └── test_report.md                   # Fault-injection MTTD/MTTR/availability report
├── nginx/
│   ├── nginx.conf                       # Reverse proxy configuration
│   └── conf.d/upstream.conf             # Primary + standby upstream targets
├── target-app/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── app/main.py                      # Sample FastAPI app + /chaos/* fault endpoints
│   └── tests/test_target_app.py
├── scripts/
│   ├── auto_push.ps1                    # Debounced GitHub auto-commit & push watcher
│   ├── fault_injector.py                # Chaos fault injection CLI
│   ├── locustfile.py                    # Load test suite
│   ├── requirements.txt
│   └── run_experiments.py               # Automated chaos + SLA experiment runner
└── platform/
    ├── backend/
    │   ├── Dockerfile
    │   ├── alembic.ini
    │   ├── pytest.ini
    │   ├── requirements.txt
    │   ├── alembic/versions/            # 0001..0007 SQLAlchemy schema migrations
    │   ├── app/
    │   │   ├── main.py                  # FastAPI lifespan, schema check, CORS & /metrics
    │   │   ├── api/routes.py            # Auth, User/Admin REST routes, OTP delete & /ws/live
    │   │   ├── core/                    # config.py (Supabase TLS/asyncpg), db.py, security.py
    │   │   ├── orchestrator/loop.py     # Async MAPE-K loop + real-time metric_sample events
    │   │   └── modules/
    │   │       ├── monitoring/          # HTTP health, Docker stats/logs, Prometheus gauges
    │   │       ├── detection/           # Threshold rules + Z-score + IsolationForest
    │   │       ├── diagnosis/           # 6-class root-cause classifier
    │   │       ├── recovery/            # Policy engine + Docker/Nginx/DB/Webhook executors
    │   │       ├── verification/        # Post-action health confirmation & MTTR escalation
    │   │       ├── knowledge/           # ORM models & SLA/MTTR/MTTD analytics
    │   │       ├── alerts/              # SMTP email (TLS/STARTTLS), Slack, Telegram, WS manager
    │   │       ├── auth/                # JWT RBAC, Google OAuth/dev auth & user schemas
    │   │       ├── url_probe/           # Deep URL health, DNS & TLS certificate inspector
    │   │       ├── premium/             # Anomaly intelligence & Markdown postmortems
    │   │       └── advisor/             # Gemini AI + rule-based troubleshooting chatbot
    │   └── tests/                       # PyTest unit & integration suites
    └── frontend/
        ├── Dockerfile
        ├── index.html
        ├── nginx.conf
        ├── package.json
        ├── vite.config.js
        └── src/
            ├── App.jsx                  # Role-isolated User & Admin routing + live WS store
            ├── main.jsx
            ├── api/client.js            # REST client
            ├── styles/theme.css         # Monochrome Dark/Light enterprise theme
            ├── hooks/                   # useAuth.jsx, useLiveWebSocket.js, useTheme.jsx
            ├── charts/                  # chartSetup.js, TelemetryCharts.jsx, ReportCharts.jsx
            ├── components/              # Layout, CommandPalette (Ctrl+K), AdvisorChatbot, StatusBadge
            ├── pages/
            │   ├── LoginPage.jsx        # User (Sign In/Register/Google) & Admin login tabs
            │   ├── OverviewPage.jsx     # Admin fleet cards, MAPE-K loop & real-time WS stream
            │   ├── AdminUsersPage.jsx   # Plan breakdown charts & subscriber history
            │   ├── AdminUrlChecksPage.jsx
            │   ├── IncidentsPage.jsx    # Searchable incidents + slide-over investigation drawer
            │   ├── UserCheckGuidePage.jsx
            │   ├── UserMonitoringPage.jsx   # 24/7 continuous monitor + OTP delete verification
            │   ├── UserPremiumPlansPage.jsx # Plan checkout & billing receipts
            │   ├── UserReportsAlertsPage.jsx
            │   ├── UserSettingsPage.jsx # Profile, password, OTP/alerts & preferences
            │   └── PublicStatusPage.jsx # Shareable public uptime status page
            └── __tests__/dashboard.test.jsx
```

---

## Architecture & Tech Stack

- **Platform Backend**: Python 3.10+, FastAPI (async), SQLAlchemy 2.0, Alembic, PostgreSQL / Supabase (`asyncpg` with automatic TLS)
- **Monitoring**: HTTP health/info probes, Docker SDK (`docker-py`), Prometheus (`/metrics`)
- **Anomaly & Fault Detection**: DB threshold rules + rolling Z-Score (NumPy) + `IsolationForest` (scikit-learn, Pandas)
- **Diagnosis & Recovery**: 6-class classifier (`crash`, `hang`, `memory_leak`, `overload`, `db_failure`, `bad_deployment`), preferred-action policy learning, Docker/Nginx/DB/Redis/Webhook recovery executors
- **Security**: Separate User & Admin portal enforcement, JWT RBAC, Google Sign-In (`GOOGLE_CLIENT_ID`), and 6-digit OTP email verification before deleting monitored web applications
- **Frontend Dashboard**: React (Vite), Chart.js (`react-chartjs-2`), WebSocket `/ws/live`, `Ctrl+K` Command Palette, monochrome dark/light UI, Gemini AI Error Advisor
- **Notifications**: SMTP Email (`STARTTLS` port 587 / `SSL` port 465), Slack Webhook, Telegram Bot API
- **Testing & CI**: PyTest (backend & target-app), Vitest (frontend), Locust (load testing), GitHub Actions

---

## Quickstart

### Option 1: Docker Compose (Single Command)

1. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
2. Build and start all containers:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:5173** (admin credentials configured via `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` in `.env`).

### Option 2: Run Locally (Without Docker)

Start each service in separate terminals from `self-healing-platform/`:

```powershell
# 1. Sample target application (http://127.0.0.1:8001)
uvicorn app.main:app --app-dir target-app --host 127.0.0.1 --port 8001

# 2. Platform backend (http://127.0.0.1:8000)
cd platform/backend
uvicorn app.main:app --host 127.0.0.1 --port 8000

# 3. React frontend dashboard (http://127.0.0.1:5173)
cd platform/frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

*(Optional)* Start the auto-sync watcher to commit and push saved repository changes automatically:
```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/auto_push.ps1
```

---

## Fault-Injection Demo Steps

Use `scripts/fault_injector.py` against `http://localhost:8001`:

```bash
# 1. Simulate database failure -> auto reconnect_db
python scripts/fault_injector.py --target-url http://localhost:8001 --fault db_disconnect

# 2. Simulate service hang -> auto restart_service
python scripts/fault_injector.py --target-url http://localhost:8001 --fault hang --delay 4.0

# 3. Simulate process crash -> auto restart_service
python scripts/fault_injector.py --target-url http://localhost:8001 --fault crash

# 4. Run full 5-scenario chaos + Locust experiment suite and regenerate docs/test_report.md
python scripts/run_experiments.py
```

---

## Running Tests

### Backend & Target App (PyTest)
```bash
cd target-app && pytest -v
cd ../platform/backend && pytest -v
```

### Frontend (Vitest + Production Build)
```bash
cd platform/frontend
npm install
npm test
npm run build
```

### Load Testing (Locust)
```bash
locust -f scripts/locustfile.py --headless -u 20 -r 5 -t 15s --host http://localhost:8080
```
