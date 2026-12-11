# Web Application Self-Healing Platform

An autonomous **MAPE-K** (Monitor, Analyze, Plan, Execute over a shared Knowledge base) self-healing platform for containerized web applications. It continuously monitors target services, detects threshold breaches and statistical/ML anomalies, diagnoses probable root causes, applies automated recovery actions, verifies health restoration, and streams live observability to a monochrome React dashboard.

## Architecture & Tech Stack

- **Platform Backend**: Python, FastAPI (async), SQLAlchemy 2.0, Alembic, PostgreSQL 15
- **Monitoring**: HTTP health/info probes, Docker SDK (`docker-py`) container stats & log inspection, Prometheus (`/metrics`)
- **Anomaly & Fault Detection**: Configurable DB threshold rules + rolling Z-Score (NumPy) + multivariate `IsolationForest` (scikit-learn, Pandas)
- **Diagnosis & Recovery**: Rule-based 6-class classifier (`crash`, `hang`, `memory_leak`, `overload`, `db_failure`, `bad_deployment`), policy engine with preferred-action learning & cooldowns, executors for container restart/rollback/scale-out, Redis flush, DB reconnect, and Nginx upstream rerouting
- **Frontend Dashboard**: React (Vite), Chart.js (`react-chartjs-2`), WebSocket `/ws/live`, dark/light monochrome UI, JWT RBAC (`admin` / `viewer`)
- **Notifications**: SMTP Email, Slack Webhook, Telegram Bot API
- **Testing & CI**: PyTest, Vitest, Locust load testing, GitHub Actions

See [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md), and [docs/test_report.md](docs/test_report.md) for detailed documentation and measured results.

---

## Quickstart (Docker Compose — Single Command)

1. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
2. Build and start all services (`postgres`, `redis`, `target-app-primary`, `target-app-standby`, `nginx`, `platform-backend`, `platform-frontend`):
   ```bash
   docker compose up --build
   ```
3. Access the services:
   - **Dashboard**: `http://localhost:5173` (default seeded admin from `.env`: `admin@selfheal.local` / `change_me_admin_password`)
   - **Backend API & Docs**: `http://localhost:8000/docs`
   - **Prometheus Metrics**: `http://localhost:8000/metrics`
   - **Nginx Load Balancer (Target App)**: `http://localhost:8080/health`

---

## Fault-Injection Demo Steps

Once the stack is running (or locally via Uvicorn), register `target-app-primary` in the **Applications** page (`http://target-app-primary:8001` / `http://target-app-primary:8001/health`, container `target-app-primary`), then inject faults with `scripts/fault_injector.py`:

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
