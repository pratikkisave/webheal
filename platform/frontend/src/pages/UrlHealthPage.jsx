import { useState } from "react";
import { api } from "../api/client";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";

export default function UrlHealthPage({ addToast }) {
  const { isAdmin } = useAuth();
  const [url, setUrl] = useState("http://127.0.0.1:8001");
  const [appName, setAppName] = useState("");
  const [containerName, setContainerName] = useState("external-web-app");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [onboarding, setOnboarding] = useState(false);

  async function handleProbe(e) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.probeUrl(url);
      setReport(res);
      addToast?.(
        `Pre-Flight Check: ${res.status}`,
        `Health Score ${res.health_score}/100 (${res.response_time_ms}ms)`,
        res.status === "UP" ? "success" : "error"
      );
    } catch (err) {
      addToast?.("Probe Failed", err.message, "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleOnboard() {
    if (!appName.trim()) {
      addToast?.("App Name Required", "Enter a unique application name before onboarding.", "error");
      return;
    }
    setOnboarding(true);
    try {
      const res = await api.onboardUrl({
        name: appName.trim(),
        url,
        container_name: containerName.trim() || "external-web-app",
      });
      setReport(res.preflight_report);
      addToast?.(
        "Application Onboarded",
        `${res.application.name} registered at ${res.application.health_url}`,
        "success"
      );
      setAppName("");
    } catch (err) {
      addToast?.("Onboarding Failed", err.message, "error");
    } finally {
      setOnboarding(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>URL Health Check &amp; Pre-Flight Probe</h1>
          <div className="muted">
            Inspect any web application URL first (HTTP, DNS, TLS, latency, auto-discovered /health) before monitoring
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <h3>Check Web Application Health via URL</h3>
        <form onSubmit={handleProbe} className="form-grid">
          <div style={{ gridColumn: "span 2" }}>
            <label htmlFor="probeUrl">Web Application URL</label>
            <input
              id="probeUrl"
              required
              placeholder="https://your-web-app.com or http://127.0.0.1:8001"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="onboardName">Optional App Name (for onboarding)</label>
            <input
              id="onboardName"
              placeholder="my-production-api"
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="onboardContainer">Container / Host ID</label>
            <input
              id="onboardContainer"
              value={containerName}
              onChange={(e) => setContainerName(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? "Checking..." : "Check Health First"}
            </button>
            {isAdmin && report && (
              <button
                type="button"
                className="btn"
                disabled={onboarding}
                onClick={handleOnboard}
              >
                {onboarding ? "Onboarding..." : "Onboard App"}
              </button>
            )}
          </div>
        </form>
      </div>

      {report && (
        <>
          <div className="grid-cards">
            <div className="card">
              <div className="muted">Pre-Flight Health Score</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.health_score} suffix="/100" />
              </div>
              <StatusBadge value={report.status} />
            </div>

            <div className="card">
              <div className="muted">HTTP Status &amp; Latency</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.response_time_ms} suffix="ms" />
              </div>
              <div className="muted">HTTP {report.http_status_code || "UNREACHABLE"}</div>
            </div>

            <div className="card">
              <div className="muted">DNS Resolution</div>
              <div className="kpi-value">
                <AnimatedNumber value={report.dns_time_ms} suffix="ms" />
              </div>
              <div className="muted">Target: {report.normalized_base_url}</div>
            </div>

            <div className="card">
              <div className="muted">TLS / SSL Certificate</div>
              <div className="kpi-value">
                {report.tls_valid === null
                  ? "HTTP"
                  : report.tls_valid
                  ? `${report.tls_days_remaining ?? "OK"}d`
                  : "INVALID"}
              </div>
              <div className="muted">
                {report.tls_issuer || (report.tls_valid === null ? "Plain HTTP endpoint" : "TLS check")}
              </div>
            </div>
          </div>

          <div className="grid-charts">
            <div className="card">
              <h3>Diagnostic Findings &amp; Recommendations</h3>
              <div className="muted" style={{ marginBottom: "0.65rem" }}>
                Discovered Health URL: <code>{report.discovered_health_url}</code>
              </div>

              {report.issues.length > 0 && (
                <div style={{ marginBottom: "0.85rem" }}>
                  <strong style={{ fontSize: "0.85rem" }}>Detected Issues</strong>
                  <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.2rem" }}>
                    {report.issues.map((issue, idx) => (
                      <li key={idx} style={{ fontSize: "0.86rem" }}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <strong style={{ fontSize: "0.85rem" }}>Agent Recommendations</strong>
                <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.2rem" }}>
                  {report.recommendations.map((rec, idx) => (
                    <li key={idx} className="muted" style={{ fontSize: "0.86rem" }}>{rec}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="card">
              <h3>Health Endpoint Payload</h3>
              <pre className="json-box">
                {JSON.stringify(
                  {
                    discovered_health_url: report.discovered_health_url,
                    db_connected: report.db_connected,
                    server_header: report.server_header || null,
                    payload: report.health_payload,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
