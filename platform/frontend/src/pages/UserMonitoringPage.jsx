import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import TelemetryCharts from "../charts/TelemetryCharts";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";

export default function UserMonitoringPage({ addToast, liveTick, lastEvent, liveEvents = [], onAskAdvisor }) {
  const { plan } = useAuth();
  const [apps, setApps] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [metrics, setMetrics] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("http://127.0.0.1:8001");
  const [busy, setBusy] = useState(false);
  const [editingApp, setEditingApp] = useState(null);
  const [fleetFilter, setFleetFilter] = useState("ALL");
  const [copiedBadge, setCopiedBadge] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteOtpInfo, setDeleteOtpInfo] = useState(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);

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

  useEffect(() => {
    if (!isPaid || !lastEvent || lastEvent.type !== "metric_sample" || !lastEvent.data) {
      return;
    }
    const sample = lastEvent.data;
    const ownsApp = apps.some((a) => a.id === sample.app_id);
    if (!ownsApp) return;

    setApps((prev) =>
      prev.map((a) =>
        a.id === sample.app_id
          ? {
              ...a,
              status: sample.status || a.status,
              latest_metric: {
                ...(a.latest_metric || {}),
                response_time_ms: sample.response_time_ms,
                cpu_percent: sample.cpu_percent,
                memory_percent: sample.memory_percent,
                error_rate: sample.error_rate,
                db_connected: sample.db_connected,
              },
            }
          : a
      )
    );
    if (sample.app_id === selectedId) {
      setMetrics((prev) => [
        ...prev.slice(-39),
        {
          timestamp: sample.timestamp || new Date().toISOString(),
          cpu_percent: sample.cpu_percent,
          memory_percent: sample.memory_percent,
          response_time_ms: sample.response_time_ms,
          error_rate: sample.error_rate,
        },
      ]);
    }
  }, [lastEvent, isPaid, selectedId, apps]);

  const myLiveEvents = useMemo(() => {
    const ownedIds = new Set(apps.map((a) => a.id));
    return liveEvents.filter((ev) => ev.data?.app_id && ownedIds.has(ev.data.app_id)).slice(0, 6);
  }, [liveEvents, apps]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") setEditingApp(null);
    }
    if (editingApp) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingApp]);

  const filteredApps = useMemo(() => {
    if (fleetFilter === "ALL") return apps;
    if (fleetFilter === "HEALTHY") return apps.filter((a) => !a.maintenance_mode && a.status === "UP");
    return apps.filter((a) => a.maintenance_mode || a.status !== "UP");
  }, [apps, fleetFilter]);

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

  async function startDeleteOtpFlow(app) {
    setDeleteTarget(app);
    setDeleteOtpInfo(null);
    setOtpInput("");
    setOtpError("");
    setOtpBusy(true);
    try {
      const info = await api.requestDeleteUserAppOtp(app.id);
      setDeleteOtpInfo(info);
    } catch (err) {
      setOtpError(err.message);
    } finally {
      setOtpBusy(false);
    }
  }

  async function confirmDeleteWithOtp(e) {
    e.preventDefault();
    if (!deleteTarget) return;
    setOtpError("");
    setOtpBusy(true);
    try {
      await api.deleteUserApp(deleteTarget.id, otpInput.trim());
      addToast?.("Removed", `OTP verified — stopped 24/7 monitoring for ${deleteTarget.name}`, "info");
      if (selectedId === deleteTarget.id) setSelectedId(null);
      if (editingApp?.id === deleteTarget.id) setEditingApp(null);
      setDeleteTarget(null);
      setDeleteOtpInfo(null);
      setOtpInput("");
      await load();
    } catch (err) {
      setOtpError(err.message);
    } finally {
      setOtpBusy(false);
    }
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

  async function copyBadgeMarkdown(slug) {
    const md = `![Uptime](${api.baseUrl}/api/public/badge/${slug}.svg)`;
    try {
      await navigator.clipboard?.writeText(md);
      setCopiedBadge(true);
      setTimeout(() => setCopiedBadge(false), 1800);
    } catch {
      // ignore clipboard errors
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
            Monitor production web services continuously, trigger recovery webhooks, manage maintenance windows &amp; public status pages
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

      {apps.length > 0 && (
        <div className="filter-bar">
          <div className="chip-group" role="group" aria-label="Filter monitored fleet">
            {[
              { id: "ALL", label: `All Services (${apps.length})` },
              { id: "HEALTHY", label: "Healthy Services" },
              { id: "ATTENTION", label: "Maintenance / Alerts" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`chip-btn${fleetFilter === item.id ? " active" : ""}`}
                onClick={() => setFleetFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="muted" style={{ fontSize: "0.78rem" }}>
            Click any service card to inspect its live telemetry chart
          </span>
        </div>
      )}

      <div className="grid-cards">
        {apps.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              Add your first web application URL above to start 24-hour continuous monitoring.
            </p>
          </div>
        ) : (
          filteredApps.map((app) => (
            <div
              key={app.id}
              className="card"
              onClick={() => setSelectedId(app.id)}
              style={{
                cursor: "pointer",
                borderColor: app.id === selectedId ? "var(--text-primary)" : undefined,
                borderWidth: app.id === selectedId ? "1.5px" : undefined,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                <strong>{app.name}</strong>
                <StatusBadge value={app.maintenance_mode ? "DEGRADED" : app.status} />
              </div>
              <div className="muted" style={{ fontSize: "0.78rem", margin: "0.25rem 0 0.7rem", wordBreak: "break-all" }}>
                {app.health_url}
              </div>
              <div className="kpi-value" style={{ fontSize: "1.5rem" }}>
                <AnimatedNumber value={app.availability_percent} suffix="%" />
              </div>
              <div className="meter-track" style={{ marginBottom: "0.55rem" }}>
                <div className="meter-fill" style={{ width: `${Math.min(100, app.availability_percent || 0)}%` }} />
              </div>
              <div className="muted" style={{ fontSize: "0.78rem", marginBottom: "0.75rem" }}>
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
                    setCopiedBadge(false);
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
                    startDeleteOtpFlow(app);
                  }}
                >
                  Stop
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editingApp &&
        createPortal(
          <div
            className="drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Monitoring settings for ${editingApp.name}`}
            onClick={() => setEditingApp(null)}
          >
            <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <div style={{ fontWeight: 700, fontSize: "1.02rem" }}>
                  Service Configuration — {editingApp.name}
                </div>
                <div className="muted" style={{ fontSize: "0.78rem" }}>
                  Probe cadence, auto-recovery webhook &amp; public status badge
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setEditingApp(null)}>
                Close
              </button>
            </div>

            <div className="drawer-body">
              <form onSubmit={handleSaveAppSettings} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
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

                <div>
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

                <label style={{ display: "flex", alignItems: "center", gap: "0.55rem", textTransform: "none" }}>
                  <input
                    type="checkbox"
                    style={{ width: "auto" }}
                    checked={Boolean(editingApp.maintenance_mode)}
                    onChange={(e) =>
                      setEditingApp({ ...editingApp, maintenance_mode: e.target.checked })
                    }
                  />
                  Maintenance Mode (Pause Alerts during scheduled deploy)
                </label>

                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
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
                <div className="card" style={{ padding: "0.9rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                    <strong style={{ fontSize: "0.84rem" }}>Embeddable Uptime Badge</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => copyBadgeMarkdown(editingApp.public_slug)}
                    >
                      {copiedBadge ? "Copied" : "Copy Markdown"}
                    </button>
                  </div>
                  <code style={{ display: "block", wordBreak: "break-all" }}>
                    {`![Uptime](${api.baseUrl}/api/public/badge/${editingApp.public_slug}.svg)`}
                  </code>
                </div>
              )}
            </div>
          </div>
        </div>,
          document.body
        )}

      {deleteTarget &&
        createPortal(
          <div
            className="google-chooser-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Delete application OTP verification"
            onClick={() => !otpBusy && setDeleteTarget(null)}
          >
            <div className="card google-chooser-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
              <h3 style={{ margin: 0 }}>OTP Verification Required</h3>
              <button
                type="button"
                className="btn btn-sm"
                disabled={otpBusy}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
            </div>
            <p className="muted" style={{ marginTop: 0, fontSize: "0.84rem" }}>
              Deleting <strong>{deleteTarget.name}</strong> stops 24/7 monitoring permanently.
              {deleteOtpInfo?.delivery === "email" ? (
                <>
                  {" "}We sent a 6-digit OTP email to <strong>{deleteOtpInfo.recipient}</strong>. Check your inbox (and spam folder).
                </>
              ) : deleteOtpInfo?.recipient ? (
                <>
                  {" "}Enter the 6-digit OTP for <strong>{deleteOtpInfo.recipient}</strong> below.
                </>
              ) : null}
            </p>

            {deleteOtpInfo?.dev_otp_preview && (
              <div
                style={{
                  padding: "0.65rem 0.75rem",
                  borderRadius: "7px",
                  border: "1px dashed var(--border-strong)",
                  background: "var(--bg-input)",
                  marginBottom: "0.75rem",
                  fontSize: "0.8rem",
                }}
              >
                <div style={{ marginBottom: "0.25rem" }}>
                  Live email not sent ({deleteOtpInfo.email_error || "SMTP not configured in .env"}).
                </div>
                <div>
                  Preview OTP: <strong style={{ letterSpacing: "0.14em" }}>{deleteOtpInfo.dev_otp_preview}</strong>
                </div>
              </div>
            )}

            <form onSubmit={confirmDeleteWithOtp} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div>
                <label htmlFor="deleteAppOtp">6-Digit OTP Code</label>
                <input
                  id="deleteAppOtp"
                  autoFocus
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="Enter 6-digit OTP"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  style={{
                    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                    fontSize: "1.1rem",
                    letterSpacing: "0.22em",
                    textAlign: "center",
                  }}
                />
              </div>

              {otpError && (
                <div style={{ color: "var(--text-primary)", fontSize: "0.82rem", fontWeight: 600 }}>
                  {otpError}
                </div>
              )}

              <div style={{ display: "flex", gap: "0.5rem", justifyContent: "space-between", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={otpBusy}
                  onClick={() => startDeleteOtpFlow(deleteTarget)}
                >
                  Resend OTP
                </button>
                <button type="submit" className="btn btn-danger btn-sm" disabled={otpBusy || !otpInput.trim()}>
                  {otpBusy ? "Verifying..." : "Verify OTP & Delete"}
                </button>
              </div>
            </form>
          </div>
        </div>,
          document.body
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
                  <td><strong>{inc.app_name}</strong></td>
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

      {myLiveEvents.length > 0 && (
        <div className="card" style={{ marginTop: "1rem" }}>
          <h3 style={{ marginBottom: "0.6rem" }}>Live Monitoring Heartbeats</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: "0.78rem" }}>
            {myLiveEvents.map((ev) => (
              <div
                key={ev.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "0.38rem 0.6rem",
                  borderRadius: "6px",
                  background: "var(--bg-input)",
                  border: "1px solid var(--border)",
                }}
              >
                <span>
                  <strong>[{String(ev.type).toUpperCase()}]</strong> {ev.data?.app_name}{" "}
                  {ev.data?.response_time_ms !== undefined
                    ? `latency=${ev.data.response_time_ms}ms status=${ev.data.status}`
                    : ev.data?.fault_type || ""}
                </span>
                <span className="muted">
                  {new Date(ev.receivedAt).toLocaleTimeString([], { hour12: false })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
