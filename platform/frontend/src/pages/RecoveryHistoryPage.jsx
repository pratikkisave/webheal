import { useEffect, useState } from "react";
import { api } from "../api/client";
import { ActionSuccessChart } from "../charts/ReportCharts";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";

export default function RecoveryHistoryPage({ liveTick }) {
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState([]);

  useEffect(() => {
    Promise.all([api.getRecoveryHistory(), api.getRecoveryStats()]).then(([h, s]) => {
      setHistory(h);
      setStats(s);
    });
  }, [liveTick]);

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • RECOVERY AUDIT"
        title="Recovery History"
        subtitle="Executed automated recovery actions, verification results, and historical effectiveness rates per action type."
      />

      <AnimatedContent distance={45} duration={0.65} stagger={0.09} trigger="mount">
        <div className="grid-charts">
        <div className="card">
          <h3>Success Rate by Action Type (%)</h3>
          <ActionSuccessChart actionStats={stats} />
        </div>
        <div className="card">
          <h3>Action Effectiveness Summary</h3>
          {stats.length === 0 ? (
            <p className="muted">No recovery actions executed yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Attempts</th>
                  <th>Verified Healthy</th>
                  <th>Success %</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={s.action_name}>
                    <td><code>{s.action_name}</code></td>
                    <td>{s.total_attempts}</td>
                    <td>{s.verified_healthy}</td>
                    <td><strong>{s.success_rate_percent}%</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card table-wrap">
        <h3>Audit Log</h3>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Incident</th>
              <th>App</th>
              <th>Fault</th>
              <th>Action</th>
              <th>Attempt</th>
              <th>Mode</th>
              <th>Verified</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {history.length === 0 ? (
              <tr>
                <td colSpan="9" className="muted">No recovery executions logged yet.</td>
              </tr>
            ) : (
              history.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.executed_at).toLocaleString()}</td>
                  <td>#{item.incident_id}</td>
                  <td>{item.app_name}</td>
                  <td><code>{item.fault_type}</code></td>
                  <td><code>{item.action_name}</code></td>
                  <td>#{item.attempt_number}</td>
                  <td>{item.dry_run ? "DRY-RUN" : "LIVE"}</td>
                  <td>
                    <StatusBadge value={item.verified_healthy ? "RESOLVED" : "FAILED"} />
                  </td>
                  <td className="muted">{item.details}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </AnimatedContent>
    </div>
  );
}

