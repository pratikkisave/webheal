import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import MagicBento from "../components/MagicBento";
import MaskedHeading from "../components/MaskedHeading";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Enter Your Web App URL",
    desc: "Paste any http:// or https:// application address (for example https://app.example.com or http://127.0.0.1:8001).",
  },
  {
    step: "02",
    title: "Automated Multi-Signal Probe",
    desc: "Our agent resolves DNS, validates HTTPS TLS certificates, discovers /health or /healthz endpoints, and measures response latency.",
  },
  {
    step: "03",
    title: "Instant Health Score & Action Plan",
    desc: "Review a 0–100 diagnostic score and remediation guidance—or upgrade to Premium for 24/7 continuous autonomous self-healing.",
  },
];

const PROBE_PRESETS = [
  { label: "Sample Target App (:8001)", url: "http://127.0.0.1:8001" },
  { label: "Platform API Health (:8000)", url: "http://127.0.0.1:8000/health" },
];

const HEALX_BENTO_ITEMS = [
  {
    label: "Telemetry",
    title: "Telemetry Analytics",
    description: "Real-time CPU, latency, and anomaly scoring across production nodes.",
    visual: "analytics",
    route: "/overview",
  },
  {
    label: "Command Center",
    title: "Unified Dashboard",
    description: "Monitor availability, MTTD, and recovery velocity in one console.",
    visual: "dashboard",
    route: "/overview",
  },
  {
    label: "Incident Copilot",
    title: "AI Root-Cause Triage",
    description: "Gemini-assisted SRE playbooks pinpoint deep failures automatically.",
    visual: "collaboration",
    colSpan: 2,
    rowSpan: 2,
    route: "/monitor",
  },
  {
    label: "Self-Healing",
    title: "Autonomous MAPE-K Loop",
    description: "Monitor, diagnose, execute remediation, and verify zero-downtime recovery.",
    visual: "automation",
    colSpan: 2,
    rowSpan: 2,
    route: "/overview",
  },
  {
    label: "Ecosystem",
    title: "Stack Integration",
    description: "Connect Email, Slack webhooks, Telegram alerts, and public status badges.",
    visual: "integration",
    route: "/user-reports",
  },
  {
    label: "Governance",
    title: "Enterprise Security",
    description: "Role-based JWT auth and OTP email verification for destructive actions.",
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

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        String(item.discovered_health_url || "").toLowerCase().includes(q) ||
        String(item.status || "").toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  const probeStages = useMemo(() => {
    const completed = Boolean(report) && !loading;
    return [
      { label: "1. DNS Resolution", done: completed, detail: report ? `${report.dns_time_ms}ms` : loading ? "Resolving..." : "Ready" },
      { label: "2. TLS / SSL Audit", done: completed, detail: report ? (report.tls_valid === null ? "HTTP" : report.tls_valid ? "Valid" : "Invalid") : loading ? "Checking..." : "Ready" },
      { label: "3. Endpoint Discovery", done: completed, detail: report ? `HTTP ${report.http_status_code || "ERR"}` : loading ? "Probing..." : "Ready" },
      { label: "4. Latency Benchmark", done: completed, detail: report ? `${report.response_time_ms}ms` : loading ? "Timing..." : "Ready" },
      { label: "5. Readiness Score", done: completed, detail: report ? `Status: ${report.status}` : loading ? "Scoring..." : "Ready" },
    ];
  }, [report, loading]);

  return (
    <div>
      <section className="healx-hero" aria-label="HEALX AI hero banner">
        <div className="healx-hero-top">
          <span className="badge">AUTONOMOUS FAILURE RECOVERY • MAPE-K</span>
          <Link to="/upgrade" className="btn btn-primary btn-sm">
            {plan === "free" ? "Upgrade to Premium Monitoring →" : `Active Plan: ${plan.toUpperCase()}`}
          </Link>
        </div>
        <MaskedHeading
          text="HEALX AI"
          tag="h1"
          mediaType="image"
          src="/healx-mesh.svg"
          fillScale={1.3}
          parallax={34}
          reveal="scale"
          trigger="mount"
          spotlight
          spotlightRadius={180}
          outline
          outlineWidth={1.2}
          align="left"
          textScale={0.13}
          className="healx-hero-title"
        />
        <p className="muted" style={{ margin: "0.4rem 0 0" }}>
          Continuous health monitoring, AI root-cause diagnosis, and automatic recovery for enterprise web applications
        </p>
      </section>

      <div className="page-header">
        <div>
          <h2 style={{ margin: 0, fontSize: "1.2rem" }}>How to Check Your Web Application</h2>
          <div className="muted">
            Enterprise 5-stage diagnostic probe for uptime, SSL, DNS, endpoint latency, and recovery readiness
          </div>
        </div>
      </div>

      <AnimatedContent
        className="grid-cards"
        distance={56}
        duration={0.75}
        stagger={0.09}
        blur={4}
        trigger="mount"
        style={{ marginBottom: "1.35rem" }}
      >
        {HOW_IT_WORKS.map((item) => (
          <div key={item.step} className="card">
            <div className="muted" style={{ fontWeight: 700, letterSpacing: "0.08em" }}>
              STEP {item.step}
            </div>
            <h3 style={{ margin: "0.35rem 0 0.4rem" }}>{item.title}</h3>
            <p className="muted" style={{ margin: 0 }}>{item.desc}</p>
          </div>
        ))}
      </AnimatedContent>

      <section style={{ marginBottom: "1.35rem" }} aria-label="HEALX AI Architecture Showcase">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "0.75rem",
          }}
        >
          <div>
            <span className="eyebrow">Autonomous Architecture</span>
            <h2 style={{ margin: "0.2rem 0 0", fontSize: "1.2rem" }}>
              HEALX AI Self-Healing Capabilities
            </h2>
          </div>
          <span className="muted" style={{ fontSize: "0.85rem" }}>
            Click any module to open its live workspace or plan controls
          </span>
        </div>

        <MagicBento
          items={HEALX_BENTO_ITEMS}
          columns={4}
          rowHeight={190}
          gap={12}
          radius={16}
          theme={theme === "light" ? "light" : "dark"}
          enableBorderGlow
          enableSpotlight
          spotlightRadius={300}
          enableStars
          clickEffect
          onItemClick={(item) => {
            if (item?.route) navigate(item.route);
          }}
        />
      </section>

      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>Run Live Web Application Health Check</h3>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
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
          </div>
        </div>

        <form onSubmit={handleCheck} className="form-grid">
          <div style={{ gridColumn: "span 3" }}>
            <label htmlFor="userProbeUrl">Web Application URL</label>
            <input
              id="userProbeUrl"
              required
              placeholder="https://your-web-app.com or http://127.0.0.1:8001"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? "Checking URL..." : "Check Web App Health"}
          </button>
        </form>

        <div className="probe-stages">
          {probeStages.map((s) => (
            <div key={s.label} className={`probe-stage${s.done ? " done" : ""}`}>
              <span className={`status-dot${loading ? " is-pulsing" : ""}`} />
              <div>
                <div style={{ fontWeight: 600 }}>{s.label}</div>
                <div className="muted" style={{ fontSize: "0.72rem" }}>{s.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {report && (
        <>
          <div className="grid-cards">
            <div className="card">
              <div className="muted">Health Score</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.health_score} suffix="/100" />
              </div>
              <StatusBadge value={report.status} />
            </div>

            <div className="card">
              <div className="muted">Response Latency</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.response_time_ms} suffix="ms" />
              </div>
              <div className="muted">HTTP Status: {report.http_status_code || "UNREACHABLE"}</div>
            </div>

            <div className="card">
              <div className="muted">DNS Resolution</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.dns_time_ms} suffix="ms" />
              </div>
              <div className="muted">{report.normalized_base_url}</div>
            </div>

            <div className="card">
              <div className="muted">TLS / SSL Status</div>
              <div className="kpi-value">
                {report.tls_valid === null
                  ? "HTTP"
                  : report.tls_valid
                  ? `${report.tls_days_remaining ?? "OK"}d`
                  : "INVALID"}
              </div>
              <div className="muted">
                {report.tls_issuer || (report.tls_valid === null ? "Non-HTTPS URL" : "Certificate check")}
              </div>
            </div>
          </div>

          <div className="grid-charts">
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", marginBottom: "0.65rem" }}>
                <h3 style={{ margin: 0 }}>Diagnostic Report</h3>
                <div style={{ display: "flex", gap: "0.4rem" }}>
                  <button type="button" className="btn btn-sm" onClick={() => setShowRawJson((v) => !v)}>
                    {showRawJson ? "Hide JSON" : "Raw Payload"}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={copyReportJson}>
                    {copiedReport ? "Copied" : "Copy JSON"}
                  </button>
                </div>
              </div>
              <div className="muted" style={{ marginBottom: "0.65rem" }}>
                Health Endpoint Checked: <code>{report.discovered_health_url}</code>
              </div>
              {report.issues.length > 0 && (
                <div style={{ marginBottom: "0.85rem" }}>
                  <strong style={{ fontSize: "0.85rem" }}>Issues Found</strong>
                  <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.2rem" }}>
                    {report.issues.map((issue, idx) => (
                      <li key={idx} style={{ fontSize: "0.86rem" }}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div>
                <strong style={{ fontSize: "0.85rem" }}>Recommendations</strong>
                <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.2rem" }}>
                  {report.recommendations.map((rec, idx) => (
                    <li key={idx} className="muted" style={{ fontSize: "0.86rem" }}>{rec}</li>
                  ))}
                </ul>
              </div>
              {showRawJson && (
                <pre className="json-box" style={{ marginTop: "0.85rem" }}>
                  {JSON.stringify(report.health_payload ?? report, null, 2)}
                </pre>
              )}
            </div>

            <div className="card">
              <h3>Want 24/7 Autonomous Self-Healing?</h3>
              <p className="muted">
                Manual URL checks show current status. Upgrade to <strong>Pro</strong> or{" "}
                <strong>Enterprise</strong> to continuously monitor every 5 seconds, predict crashes
                before outage, trigger recovery webhooks, and automatically restore failed services.
              </p>
              <Link to="/upgrade" className="btn btn-primary">
                Explore &amp; Buy Premium Plans →
              </Link>
            </div>
          </div>
        </>
      )}

      <div className="card table-wrap">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>My URL Check History</h3>
          <input
            type="search"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder="Filter history by URL or status..."
            aria-label="Filter URL check history"
            style={{ width: "240px" }}
          />
        </div>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>URL Checked</th>
              <th>Score</th>
              <th>Status</th>
              <th>Latency</th>
              <th>Re-Check</th>
            </tr>
          </thead>
          <tbody>
            {filteredHistory.length === 0 ? (
              <tr>
                <td colSpan="6" className="muted">
                  {history.length === 0
                    ? "No URL checks run yet. Enter a URL above to begin."
                    : "No checks match your search filter."}
                </td>
              </tr>
            ) : (
              filteredHistory.map((item) => (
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
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
