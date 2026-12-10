import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import TelemetryCharts from "../charts/TelemetryCharts";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";

export default function UserMonitoringPage({ addToast, liveTick, onAskAdvisor }) {
  const { plan } = useAuth();
  const [apps, setApps] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [metrics, setMetrics] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("http://127.0.0.1:8001");
  const [busy, setBusy] = useState(false);
  const [editingApp, setEditingApp] = useState(null);

  const isPaid = plan === "pro" || plan === "enterprise";

  async function load() {
    if (!isPaid) return;
    const [appList, incList] = await Promise.all([
      api.getUserApps(),
      api.getUserIncidents(),
    ]);
    setApps(appList);
    setIncidents(incList);
    const targetId = selectedId || appList[0]?.id;
    if (targetId) {
      setSelectedId(targetId);
      setMetrics(await api.getUserAppMetrics(targetId, 40));
    }
  }

  useEffect(() => {
    load();
  }, [isPaid, liveTick, selectedId]);

  async function handleAddApp(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.createUserApp({ name, url });
      addToast?.(
        "24/7 Monitoring Started",
        `${res.application.name} is now monitored continuously.`,
        "success"
      );
      setName("");
      setSelectedId(res.application.id);
      await load();
    } catch (err) {
      addToast?.("Failed to Add App", err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(id, appName) {
    await api.deleteUserApp(id);
    addToast?.("Removed", `Stopped 24/7 monitoring for ${appName}`, "info");
    if (selectedId === id) setSelectedId(null);
    if (editingApp?.id === id) setEditingApp(null);
    load();
  }

  async function handleSaveAppSettings(e) {
    e.preventDefault();
    if (!editingApp) return;
    try {
      await api.updateUserAppSettings(editingApp.id, {
        check_interval_seconds: Number(editingApp.check_interval_seconds),
        maintenance_mode: Boolean(editingApp.maintenance_mode),
        recovery_webhook_url: editingApp.recovery_webhook_url || "",
        expected_status_code: Number(editingApp.expected_status_code || 200),
      });
      addToast?.("Settings Saved", `Updated monitoring config for ${editingApp.name}`, "success");
      setEditingApp(null);
      load();
    } catch (err) {
      addToast?.("Update Failed", err.message, "error");
    }
  }

  async function handleTestWebhook(appId) {
    try {
      const res = await api.testUserAppWebhook(appId);
      addToast?.(
        res.success ? "Webhook Triggered" : "Webhook Failed",
        `HTTP ${res.status_code}: ${res.response_preview}`,
        res.success ? "success" : "error"
      );
    } catch (err) {
      addToast?.("Webhook Error", err.message, "error");
    }
  }

  async function handleDownloadPostmortem(incidentId) {
    try {
      const pm = await api.getUserPostmortem(incidentId);
      const blob = new Blob([pm.markdown], { type: "text/markdown;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `postmortem-incident-${incidentId}.md`;
      a.click();
      URL.revokeObjectURL(href);
    } catch (err) {
      addToast?.("Postmortem Error", err.message, "error");
    }
  }

  if (!isPaid) {
    return (
      <div className="card">
        <h2>24/7 Continuous Monitoring Requires a Premium Plan</h2>
        <p className="muted">
          Upgrade to <strong>Pro</strong> or <strong>Enterprise</strong> to continuously monitor your
          web applications 24 hours a day with live charts and automated self-healing.
        </p>
        <Link to="/upgrade" className="btn btn-primary">
          View &amp; Buy Premium Plans →
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>24/7 Continuous Web Monitoring</h1>
          <div className="muted">
            Monitor websites continuously, configure recovery webhooks, maintenance mode &amp; share public status pages
          </div>
        </div>
        <span className="badge badge-up">24/7 CONTINUOUS ACTIVE • {plan.toUpperCase()}</span>
      </div>

      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <h3>Add Web Application for 24/7 Monitoring</h3>
        <form onSubmit={handleAddApp} className="form-grid">
          <div>
            <label htmlFor="monAppName">Application Name</label>
            <input
              id="monAppName"
              required
              placeholder="my-storefront"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div style={{ gridColumn: "span 2" }}>
            <label htmlFor="monAppUrl">Web Application URL</label>
            <input
              id="monAppUrl"
              required
              placeholder="https://my-app.com or http://127.0.0.1:8001"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Checking & Starting..." : "Start 24/7 Monitor"}
          </button>
        </form>
      </div>

      <div className="grid-cards">
        {apps.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              Add your first web application URL above to start 24-hour continuous monitoring.
            </p>
          </div>
        ) : (
          apps.map((app) => (
            <div
              key={app.id}
              className="card"
              onClick={() => setSelectedId(app.id)}
              style={{
                cursor: "pointer",
                borderColor: app.id === selectedId ? "var(--text-primary)" : undefined,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                <strong>{app.name}</strong>
                <StatusBadge value={app.maintenance_mode ? "DEGRADED" : app.status} />
              </div>
              <div className="muted" style={{ fontSize: "0.78rem", margin: "0.25rem 0 0.7rem" }}>
                {app.health_url}
              </div>
              <div className="kpi-value" style={{ fontSize: "1.5rem" }}>
                <AnimatedNumber value={app.availability_percent} suffix="%" />
              </div>
              <div className="muted" style={{ fontSize: "0.78rem", marginBottom: "0.65rem" }}>
                Every {app.check_interval_seconds || 10}s • Latency: {app.latest_metric?.response_time_ms ?? 0}ms
                {app.maintenance_mode && " • MAINTENANCE"}
              </div>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingApp({ ...app });
                  }}
                >
                  Settings
                </button>
                {app.public_slug && (
                  <Link
                    to={`/status/${app.public_slug}`}
                    className="btn btn-sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    Status Page
                  </Link>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemove(app.id, app.name);
                  }}
                >
                  Stop
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editingApp && (
        <div className="card" style={{ marginBottom: "1.25rem", borderColor: "var(--text-primary)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
            <h3 style={{ margin: 0 }}>Monitoring &amp; Recovery Settings — {editingApp.name}</h3>
            <button type="button" className="btn btn-sm" onClick={() => setEditingApp(null)}>
              Close
            </button>
          </div>
          <form onSubmit={handleSaveAppSettings} className="form-grid">
            <div>
              <label htmlFor="checkInterval">Check Interval</label>
              <select
                id="checkInterval"
                value={editingApp.check_interval_seconds}
                onChange={(e) =>
                  setEditingApp({ ...editingApp, check_interval_seconds: Number(e.target.value) })
                }
              >
                <option value={5}>Every 5 seconds</option>
                <option value={10}>Every 10 seconds</option>
                <option value={30}>Every 30 seconds</option>
                <option value={60}>Every 60 seconds</option>
              </select>
            </div>
            <div>
              <label htmlFor="expectedCode">Expected HTTP Code</label>
              <input
                id="expectedCode"
                type="number"
                value={editingApp.expected_status_code || 200}
                onChange={(e) =>
                  setEditingApp({ ...editingApp, expected_status_code: Number(e.target.value) })
                }
              />
            </div>
            <div style={{ gridColumn: "span 2" }}>
              <label htmlFor="webhookUrl">Custom Recovery Webhook URL (optional)</label>
              <input
                id="webhookUrl"
                placeholder="https://api.render.com/deploy/... or https://your-site.com/restart"
                value={editingApp.recovery_webhook_url || ""}
                onChange={(e) =>
                  setEditingApp({ ...editingApp, recovery_webhook_url: e.target.value })
                }
              />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={Boolean(editingApp.maintenance_mode)}
                onChange={(e) =>
                  setEditingApp({ ...editingApp, maintenance_mode: e.target.checked })
                }
              />
              Maintenance Mode (Pause Alerts)
            </label>
            <div style={{ display: "flex", gap: "0.45rem" }}>
              <button type="submit" className="btn btn-primary btn-sm">
                Save Settings
              </button>
              {editingApp.recovery_webhook_url && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleTestWebhook(editingApp.id)}
                >
                  Test Webhook
                </button>
              )}
            </div>
          </form>
          {editingApp.public_slug && (
            <div className="muted" style={{ marginTop: "0.85rem", fontSize: "0.8rem" }}>
              Embeddable SVG Badge:{" "}
              <code>{`![Uptime](${api.baseUrl}/api/public/badge/${editingApp.public_slug}.svg)`}</code>
            </div>
          )}
        </div>
      )}

      {apps.length > 0 && <TelemetryCharts samples={metrics} />}

      <div className="card table-wrap">
        <h3>24/7 Fault &amp; Auto-Recovery History</h3>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>App</th>
              <th>Fault</th>
              <th>Status</th>
              <th>Auto Action</th>
              <th>MTTR</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {incidents.length === 0 ? (
              <tr>
                <td colSpan="7" className="muted">No faults detected — all monitored apps healthy.</td>
              </tr>
            ) : (
              incidents.map((inc) => (
                <tr key={inc.id}>
                  <td>{new Date(inc.detected_at).toLocaleString()}</td>
                  <td>{inc.app_name}</td>
                  <td><code>{inc.fault_type}</code></td>
                  <td><StatusBadge value={inc.status} /></td>
                  <td>{inc.resolved_by_action || "-"}</td>
                  <td>{inc.mttr_seconds ?? "-"}s</td>
                  <td style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleDownloadPostmortem(inc.id)}
                    >
                      Postmortem .md
                    </button>
                    {inc.status !== "RESOLVED" && onAskAdvisor && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onAskAdvisor(inc)}
                      >
                        Ask AI Advisor
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
