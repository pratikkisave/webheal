import { useEffect, useState } from "react";
import { api } from "../api/client";
import StatusBadge from "../components/StatusBadge";

export default function AdminUrlChecksPage({ liveTick }) {
  const [checks, setChecks] = useState([]);

  useEffect(() => {
    api.getAdminUrlChecks().then(setChecks);
  }, [liveTick]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>User URL Health Checks</h1>
          <div className="muted">
            Every web application URL health check executed by users in the User Portal
          </div>
        </div>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>User Email</th>
              <th>Checked URL</th>
              <th>Score</th>
              <th>Status</th>
              <th>HTTP</th>
              <th>Latency</th>
              <th>Issues</th>
            </tr>
          </thead>
          <tbody>
            {checks.length === 0 ? (
              <tr>
                <td colSpan="8" className="muted">
                  No user URL health checks recorded yet.
                </td>
              </tr>
            ) : (
              checks.map((c) => (
                <tr key={c.id}>
                  <td>{new Date(c.checked_at).toLocaleString()}</td>
                  <td>{c.user_email}</td>
                  <td><code>{c.discovered_health_url}</code></td>
                  <td><strong>{c.health_score}/100</strong></td>
                  <td><StatusBadge value={c.status} /></td>
                  <td>{c.http_status_code || "DOWN"}</td>
                  <td>{c.response_time_ms}ms</td>
                  <td className="muted">
                    {c.issues?.length > 0 ? c.issues.join("; ") : "Healthy"}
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
