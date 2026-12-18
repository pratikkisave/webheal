import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import MagicBento from "../components/MagicBento";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import "../components/Hero14.css";

const PROBE_PRESETS = [
  { label: "Sample App (:8001)", url: "http://127.0.0.1:8001" },
  { label: "Platform API (:8000)", url: "http://127.0.0.1:8000/health" },
];

const HEALX_MODEL_ITEMS = [
  {
    label: "Command Center",
    title: "Overview Dashboard",
    description: "Availability %, live CPU/memory/latency telemetry, and node status.",
    visual: "dashboard",
    route: "/overview",
  },
  {
    label: "Telemetry",
    title: "Telemetry Analytics",
    description: "Real-time CPU, latency, and anomaly scoring across production nodes.",
    visual: "analytics",
    route: "/overview",
  },
  {
    label: "Incident Copilot",
    title: "24/7 AI Monitor",
    description: "Continuous 5s health checks and Gemini AI root-cause triage.",
    visual: "collaboration",
    colSpan: 2,
    rowSpan: 2,
    route: "/monitor",
  },
  {
    label: "Self-Healing",
    title: "Autonomous MAPE-K Loop",
    description: "Detect, diagnose, execute remediation, and verify zero-downtime recovery.",
    visual: "automation",
    colSpan: 2,
    rowSpan: 2,
    route: "/overview",
  },
  {
    label: "Reporting",
    title: "SLA & Reports",
    description: "Export uptime trends, MTTD, MTTR, and Slack/Telegram alert status.",
    visual: "integration",
    route: "/user-reports",
  },
  {
    label: "Plans & Guard",
    title: "Premium & OTP Security",
    description: "Upgrade to 24/7 self-healing with email OTP protection.",
    visual: "security",
    route: "/upgrade",
  },
];

export default function UserCheckGuidePage({ addToast }) {
  const navigate = useNavigate();
  const { theme = "dark" } = useTheme() || {};
  const { user, plan } = useAuth();
  const [url, setUrl] = useState(
    () => localStorage.getItem("selfheal_default_probe_url") || "http://127.0.0.1:8001"
  );
  const [report, setReport] = useState(null);
  const [history, setHistory] = useState([]);
  const [historySearch, setHistorySearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showModelsModal, setShowModelsModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  async function loadHistory() {
    if (!user) return;
    try {
      const rows = await api.getUserUrlChecks();
      setHistory(Array.isArray(rows) ? rows : []);
    } catch {
      // ignore initial load error in isolated views
    }
  }

  useEffect(() => {
    loadHistory();
  }, [user]);

  useEffect(() => {
    if (!showModelsModal) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setShowModelsModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showModelsModal]);

  async function runCheck(targetUrl) {
    setLoading(true);
    try {
      const res = await api.probeUrl(targetUrl);
      setReport(res);
      setShowRawJson(false);
      addToast?.(
        `Health Check: ${res.status}`,
        `Score ${res.health_score}/100 (${res.response_time_ms}ms)`,
        res.status === "UP" ? "success" : "error"
      );
      loadHistory();
    } catch (err) {
      addToast?.("Check Failed", err.message, "error");
    } finally {
      setLoading(false);
    }
  }

  function handleCheck(e) {
    e.preventDefault();
    runCheck(url);
  }

  async function copyReportJson() {
    if (!report) return;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(report, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function openModelRoute(route) {
    setShowModelsModal(false);
    navigate(route);
  }

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        String(item.discovered_health_url || "").toLowerCase().includes(q) ||
        String(item.status || "").toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  const issues = Array.isArray(report?.issues) ? report.issues : [];
  const recommendations = Array.isArray(report?.recommendations) ? report.recommendations : [];

  return (
    <div className="check-simple-wrap">
      <div className="check-simple-head">
        <div>
          <span className="hero14__eyebrow">
            <span className="brand-dot is-live" />
            <span>INSTANT URL DIAGNOSTIC</span>
          </span>
          <h1 className="check-simple-title">Check Web Application</h1>
          <p className="muted" style={{ margin: 0, fontSize: "0.94rem" }}>
            Run an immediate health, latency, DNS, and TLS check on any web application URL.
          </p>
        </div>

        <div className="check-simple-actions">
          <button
            type="button"
            className="btn"
            aria-haspopup="dialog"
            aria-expanded={showModelsModal}
            onClick={() => setShowModelsModal(true)}
          >
            Other Models ↗
          </button>
          <Link to="/upgrade" className="btn btn-primary btn-sm">
            {plan === "free" ? "Upgrade Plan" : `Plan: ${plan.toUpperCase()}`}
          </Link>
        </div>
      </div>

      <AnimatedContent distance={22} duration={0.45} trigger="mount">
        <div className="card">
          <form onSubmit={handleCheck}>
            <label
              htmlFor="userProbeUrl"
              className="muted"
              style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.4rem" }}
            >
              Web Application URL
            </label>
            <div className="hero14__capture check-simple-capture">
              <input
                id="userProbeUrl"
                type="text"
                required
                className="hero14__input"
                placeholder="https://your-web-app.com or http://127.0.0.1:8001"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <button type="submit" className="btn btn-primary hero14__cta" disabled={loading}>
                {loading ? "Checking URL..." : "Check Web App Health"}
              </button>
            </div>
          </form>

          <div className="check-simple-presets">
            <span className="muted" style={{ fontSize: "0.78rem" }}>Try:</span>
            {PROBE_PRESETS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                className="btn btn-sm"
                onClick={() => setUrl(preset.url)}
              >
                {preset.label}
              </button>
            ))}
            {history.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: "auto" }}
                onClick={() => setShowHistory((v) => !v)}
              >
                {showHistory ? "Hide History" : `Recent Checks (${history.length})`}
              </button>
            )}
          </div>
        </div>
      </AnimatedContent>

      {report && (
        <AnimatedContent distance={18} duration={0.35} trigger="mount">
          <div className="grid-cards" style={{ marginBottom: "1rem" }}>
            <div className="card">
              <div className="muted">Health Score</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.health_score} suffix="/100" />
              </div>
              <StatusBadge value={report.status} />
            </div>

            <div className="card">
              <div className="muted">Latency</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.response_time_ms} suffix="ms" />
              </div>
              <div className="muted">HTTP {report.http_status_code || "UNREACHABLE"}</div>
            </div>

            <div className="card">
              <div className="muted">DNS / TLS</div>
              <div className="kpi-value">
                {report.tls_valid === null
                  ? "HTTP"
                  : report.tls_valid
                  ? `${report.tls_days_remaining ?? "OK"}d`
                  : "INVALID"}
              </div>
              <div className="muted">DNS: {report.dns_time_ms}ms</div>
            </div>
          </div>

          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.65rem" }}>
              <div>
                <h3 style={{ margin: 0 }}>Diagnostic Summary</h3>
                <div className="muted" style={{ fontSize: "0.84rem", marginTop: "0.2rem" }}>
                  Endpoint Checked: <code>{report.discovered_health_url}</code>
                </div>
              </div>
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowRawJson((v) => !v)}>
                  {showRawJson ? "Hide JSON" : "Raw Payload"}
                </button>
                <button type="button" className="btn btn-sm" onClick={copyReportJson}>
                  {copiedReport ? "Copied" : "Copy JSON"}
                </button>
                <Link to="/upgrade" className="btn btn-primary btn-sm">
                  Enable 24/7 Healing →
                </Link>
              </div>
            </div>

            {issues.length > 0 && (
              <div style={{ marginBottom: "0.75rem" }}>
                <strong style={{ fontSize: "0.85rem" }}>Issues Found</strong>
                <ul style={{ margin: "0.3rem 0 0", paddingLeft: "1.2rem" }}>
                  {issues.map((issue, idx) => (
                    <li key={idx} style={{ fontSize: "0.86rem" }}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}

            {recommendations.length > 0 && (
              <div>
                <strong style={{ fontSize: "0.85rem" }}>Recommendations</strong>
                <ul style={{ margin: "0.3rem 0 0", paddingLeft: "1.2rem" }}>
                  {recommendations.map((rec, idx) => (
                    <li key={idx} className="muted" style={{ fontSize: "0.86rem" }}>{rec}</li>
                  ))}
                </ul>
              </div>
            )}

            {showRawJson && (
              <pre className="json-box" style={{ marginTop: "0.85rem" }}>
                {JSON.stringify(report.health_payload ?? report, null, 2)}
              </pre>
            )}
          </div>
        </AnimatedContent>
      )}

      {showHistory && history.length > 0 && (
        <div className="card table-wrap">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
            <h3 style={{ margin: 0 }}>Recent URL Checks</h3>
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Filter checks..."
              aria-label="Filter URL check history"
              style={{ width: "210px" }}
            />
          </div>
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Endpoint</th>
                <th>Score</th>
                <th>Status</th>
                <th>Latency</th>
                <th>Re-Check</th>
              </tr>
            </thead>
            <tbody>
              {filteredHistory.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.checked_at).toLocaleString()}</td>
                  <td><code>{item.discovered_health_url}</code></td>
                  <td><strong>{item.health_score}/100</strong></td>
                  <td><StatusBadge value={item.status} /></td>
                  <td>{item.response_time_ms}ms</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={loading}
                      onClick={() => {
                        setUrl(item.input_url);
                        runCheck(item.input_url);
                      }}
                    >
                      Re-check
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModelsModal &&
        createPortal(
          <div
            className="hero14-pop-backdrop"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowModelsModal(false);
            }}
          >
            <div
              className="hero14-pop-modal hero14-pop-modal--wide"
              role="dialog"
              aria-modal="true"
              aria-label="HEALX AI Models & Modules"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", marginBottom: "1rem" }}>
                <div>
                  <span className="hero14__eyebrow" style={{ marginBottom: "0.45rem" }}>
                    <span className="brand-dot is-live" />
                    <span>HEALX AI PLATFORM</span>
                  </span>
                  <h2 style={{ margin: 0, fontSize: "1.35rem" }}>HEALX AI Models &amp; Modules</h2>
                  <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.88rem" }}>
                    Choose another intelligent model or platform workspace to open.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Close"
                  onClick={() => setShowModelsModal(false)}
                >
                  ✕
                </button>
              </div>

              <MagicBento
                items={HEALX_MODEL_ITEMS}
                theme={theme}
                columns={4}
                rowHeight={155}
                gap={12}
                radius={16}
                enableBorderGlow
                enableSpotlight
                spotlightRadius={280}
                enableTilt={false}
                clickEffect
                intro
                onItemClick={(item) => openModelRoute(item.route || "/overview")}
              />

              <div className="check-models-foot">
                <span className="muted" style={{ fontSize: "0.8rem" }}>
                  Quick links:
                </span>
                <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-sm" onClick={() => openModelRoute("/overview")}>
                    Overview
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openModelRoute("/monitor")}>
                    24/7 AI Monitor
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openModelRoute("/user-reports")}>
                    Reports
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openModelRoute("/settings")}>
                    Settings
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openModelRoute("/settings?tab=about")}>
                    About Us
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
