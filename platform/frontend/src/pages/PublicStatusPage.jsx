import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import AnimatedNumber from "../components/AnimatedNumber";
import StatusBadge from "../components/StatusBadge";
import { useTheme } from "../hooks/useTheme";

export default function PublicStatusPage() {
  const { slug } = useParams();
  const { theme, toggleTheme } = useTheme();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .getPublicStatus(slug)
      .then((res) => {
        setData(res);
        setError("");
      })
      .catch((err) => setError(err.message));
  }, [slug]);

  return (
    <div className="login-shell" style={{ alignItems: "stretch" }}>
      <div style={{ maxWidth: "820px", width: "100%", margin: "0 auto" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "1.25rem",
            flexWrap: "wrap",
            gap: "0.75rem",
          }}
        >
          <div className="brand" style={{ padding: 0 }}>
            <span className="brand-dot is-live" />
            <span>PUBLIC SERVICE STATUS</span>
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="button" className="btn btn-sm" onClick={toggleTheme}>
              {theme === "dark" ? "Light" : "Dark"}
            </button>
            <Link to="/" className="btn btn-sm">
              Back to Portal
            </Link>
          </div>
        </div>

        {error && (
          <div className="card">
            <h2>Status Page Unavailable</h2>
            <p className="muted">{error}</p>
          </div>
        )}

        {data && (
          <>
            <div className="card" style={{ marginBottom: "1rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                <div>
                  <h1 style={{ margin: 0, fontSize: "1.45rem" }}>{data.app_name}</h1>
                  <div className="muted">
                    Last checked:{" "}
                    {data.last_checked_at
                      ? new Date(data.last_checked_at).toLocaleString()
                      : "Pending"}
                  </div>
                </div>
                <StatusBadge value={data.status} />
              </div>
            </div>

            <div className="grid-cards">
              <div className="card">
                <div className="muted">24/7 Availability</div>
                <div className="kpi-value">
                  <AnimatedNumber value={data.availability_percent} suffix="%" />
                </div>
              </div>
              <div className="card">
                <div className="muted">Latest Response Latency</div>
                <div className="kpi-value">
                  <AnimatedNumber value={data.latest_latency_ms ?? 0} suffix="ms" />
                </div>
              </div>
            </div>

            <div className="card table-wrap">
              <h3>Recent Incident History</h3>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Fault</th>
                    <th>Outcome</th>
                    <th>Recovery Time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent_incidents.length === 0 ? (
                    <tr>
                      <td colSpan="4" className="muted">No incidents recorded — 100% operational.</td>
                    </tr>
                  ) : (
                    data.recent_incidents.map((inc, idx) => (
                      <tr key={idx}>
                        <td>{new Date(inc.detected_at).toLocaleString()}</td>
                        <td><code>{inc.fault_type}</code></td>
                        <td><StatusBadge value={inc.status} /></td>
                        <td>{inc.mttr_seconds ?? "-"}s</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
