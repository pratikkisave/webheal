import { useEffect, useState } from "react";
import { api } from "../api/client";
import { FaultDistributionChart, RecoveryComparisonChart } from "../charts/ReportCharts";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import ModuleHero from "../components/ModuleHero";

export default function ReportsPage({ liveTick }) {
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    api.getReportsSummary().then(setSummary);
  }, [liveTick]);

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • RELIABILITY ANALYTICS"
        title="Reliability Reports"
        subtitle="Availability SLA, average MTTD, average MTTR, auto-recovery rate, and manual vs automatic remediation comparisons."
      />

      <AnimatedContent className="grid-cards" distance={45} duration={0.65} stagger={0.08} trigger="mount">
        <div className="card">
          <div className="muted">Availability</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.availability_percent ?? 100} suffix="%" />
          </div>
        </div>
        <div className="card">
          <div className="muted">Average MTTD</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.average_mttd_seconds ?? 0} suffix="s" />
          </div>
        </div>
        <div className="card">
          <div className="muted">Average MTTR</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.average_mttr_seconds ?? 0} suffix="s" />
          </div>
        </div>
        <div className="card">
          <div className="muted">Auto-Recovered</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.auto_recovery_percent ?? 0} suffix="%" />
          </div>
          <div className="muted">
            Resolved: {summary?.resolved_incidents ?? 0} | Escalated: {summary?.escalated_incidents ?? 0}
          </div>
        </div>
      </AnimatedContent>

      <AnimatedContent distance={45} duration={0.65} delay={0.12} trigger="mount">
      <div className="grid-charts">
        <div className="card">
          <h3>Manual vs Automatic Recovery MTTR (seconds)</h3>
          <RecoveryComparisonChart comparison={summary?.comparison} />
          {summary?.comparison?.manual_is_baseline_estimate && (
            <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.5rem" }}>
              * Manual MTTR shows baseline human-response reference (300s+) when all incidents were auto-recovered.
            </div>
          )}
        </div>
        <div className="card">
          <h3>Fault Root-Cause Distribution</h3>
          <FaultDistributionChart distribution={summary?.fault_distribution} />
        </div>
      </div>

      <div className="card table-wrap">
        <h3>Per-Application Availability Breakdown</h3>
        <table>
          <thead>
            <tr>
              <th>Application</th>
              <th>Status</th>
              <th>Healthy Samples</th>
              <th>Total Samples</th>
              <th>Availability %</th>
            </tr>
          </thead>
          <tbody>
            {(summary?.per_app || []).length === 0 ? (
              <tr>
                <td colSpan="5" className="muted">No telemetry collected yet.</td>
              </tr>
            ) : (
              summary.per_app.map((row) => (
                <tr key={row.app_id}>
                  <td><strong>{row.app_name}</strong></td>
                  <td>{row.status}</td>
                  <td>{row.healthy_samples}</td>
                  <td>{row.total_samples}</td>
                  <td><strong>{row.availability_percent}%</strong></td>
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

