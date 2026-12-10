import { useEffect, useState } from "react";
import { api } from "../api/client";
import TelemetryCharts from "../charts/TelemetryCharts";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";

export default function OverviewPage({ liveTick, addToast }) {
  const [apps, setApps] = useState([]);
  const [selectedAppId, setSelectedAppId] = useState(null);
  const [metrics, setMetrics] = useState([]);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");

  async function loadOverview() {
    try {
      const [appList, report] = await Promise.all([
        api.getApps(),
        api.getReportsSummary(),
      ]);
      setApps(appList);
      setSummary(report);
      const targetId = selectedAppId || appList[0]?.id;
      if (targetId) {
        setSelectedAppId(targetId);
        const series = await api.getAppMetrics(targetId, 40);
        setMetrics(series);
      }
      setError("");
    } catch (err) {
      setError(err.message);
      addToast?.("Load error", err.message, "error");
    }
  }

  useEffect(() => {
    loadOverview();
  }, [liveTick, selectedAppId]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Platform Overview</h1>
          <div className="muted">Live application health, telemetry streams, and SLA status</div>
        </div>
        {apps.length > 0 && (
          <div style={{ minWidth: "220px" }}>
            <select
              value={selectedAppId || ""}
              onChange={(e) => setSelectedAppId(Number(e.target.value))}
              aria-label="Select monitored application"
            >
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.status})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && <div className="card" style={{ color: "var(--danger)", marginBottom: "1rem" }}>{error}</div>}

      <div className="grid-cards">
        <div className="card">
          <div className="muted">Global Availability</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.availability_percent ?? 100} suffix="%" />
          </div>
          <div className="muted">Across {apps.length} monitored app(s)</div>
        </div>
        <div className="card">
          <div className="muted">Auto-Recovered Rate</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.auto_recovery_percent ?? 0} suffix="%" />
          </div>
          <div className="muted">
            {summary?.auto_recovered_count ?? 0} / {summary?.total_incidents ?? 0} incidents
          </div>
        </div>
        <div className="card">
          <div className="muted">Average MTTD</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.average_mttd_seconds ?? 0} suffix="s" />
          </div>
          <div className="muted">Mean Time To Detect</div>
        </div>
        <div className="card">
          <div className="muted">Average MTTR</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.average_mttr_seconds ?? 0} suffix="s" />
          </div>
          <div className="muted">Mean Time To Recover</div>
        </div>
      </div>

      {apps.length === 0 ? (
        <div className="card" style={{ marginBottom: "1.25rem" }}>
          <p className="muted" style={{ margin: 0 }}>
            No user web applications monitored yet. Once a user buys a plan and adds a URL in the User Portal, live 24/7 monitoring metrics will appear here.
          </p>
        </div>
      ) : (
        <div className="grid-cards">
          {apps.map((app) => (
            <div
              key={app.id}
              className="card"
              onClick={() => setSelectedAppId(app.id)}
              style={{
                cursor: "pointer",
                borderColor: app.id === selectedAppId ? "var(--accent)" : undefined,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{app.name}</strong>
                <StatusBadge value={app.status} />
              </div>
              <div className="muted" style={{ fontSize: "0.78rem", margin: "0.25rem 0 0.75rem" }}>
                {app.health_url}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.4rem", fontSize: "0.84rem" }}>
                <div>Uptime: <strong>{app.availability_percent}%</strong></div>
                <div>Latency: <strong>{app.latest_metric?.response_time_ms ?? 0}ms</strong></div>
                <div>CPU: <strong>{app.latest_metric?.cpu_percent ?? 0}%</strong></div>
                <div>Memory: <strong>{app.latest_metric?.memory_percent ?? 0}%</strong></div>
                <div>Error Rate: <strong>{((app.latest_metric?.error_rate ?? 0) * 100).toFixed(1)}%</strong></div>
                <div>DB: <strong>{app.latest_metric?.db_connected === false ? "DOWN" : "OK"}</strong></div>
              </div>
            </div>
          ))}
        </div>
      )}

      <TelemetryCharts samples={metrics} />
    </div>
  );
}

