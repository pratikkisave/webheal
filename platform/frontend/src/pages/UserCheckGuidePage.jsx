import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";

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

export default function UserCheckGuidePage({ addToast }) {
  const { plan } = useAuth();
  const [url, setUrl] = useState("http://127.0.0.1:8001");
  const [report, setReport] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);

  async function loadHistory() {
    try {
      const rows = await api.getUserUrlChecks();
      setHistory(Array.isArray(rows) ? rows : []);
    } catch {
      // ignore initial load error in isolated views
    }
  }

  useEffect(() => {
    loadHistory();
  }, []);

  async function runCheck(targetUrl) {
    setLoading(true);
    try {
      const res = await api.probeUrl(targetUrl);
      setReport(res);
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

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>How to Check Your Web Application</h1>
          <div className="muted">
            Follow the 3-step diagnostic workflow below to inspect uptime, SSL, DNS, and latency for any web URL
          </div>
        </div>
        <Link to="/upgrade" className="btn btn-primary">
          {plan === "free" ? "Upgrade to Premium Monitoring →" : `Active Plan: ${plan.toUpperCase()}`}
        </Link>
      </div>

      <div className="grid-cards" style={{ marginBottom: "1.35rem" }}>
        {HOW_IT_WORKS.map((item) => (
          <div key={item.step} className="card">
            <div className="muted" style={{ fontWeight: 700, letterSpacing: "0.08em" }}>
              STEP {item.step}
            </div>
            <h3 style={{ margin: "0.35rem 0 0.4rem" }}>{item.title}</h3>
            <p className="muted" style={{ margin: 0 }}>{item.desc}</p>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <h3>Run Live Web Application Health Check</h3>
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
              <h3>Diagnostic Report</h3>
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
            </div>

            <div className="card">
              <h3>Want 24/7 Autonomous Self-Healing?</h3>
              <p className="muted">
                Manual URL checks show current status. Upgrade to <strong>Pro</strong> or{" "}
                <strong>Enterprise</strong> to continuously monitor every 5 seconds, predict crashes
                before outage, and automatically recover failed services.
              </p>
              <Link to="/upgrade" className="btn btn-primary">
                Explore &amp; Buy Premium Plans →
              </Link>
            </div>
          </div>
        </>
      )}

      <div className="card table-wrap">
        <h3>My URL Check History</h3>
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
            {history.length === 0 ? (
              <tr>
                <td colSpan="6" className="muted">No URL checks run yet. Enter a URL above to begin.</td>
              </tr>
            ) : (
              history.map((item) => (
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
