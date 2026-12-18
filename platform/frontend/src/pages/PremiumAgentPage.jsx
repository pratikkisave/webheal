import { useEffect, useState } from "react";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";

export default function PremiumAgentPage({ addToast, liveTick }) {
  const [insights, setInsights] = useState(null);
  const [orchStatus, setOrchStatus] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState("");
  const [postmortem, setPostmortem] = useState(null);

  async function load() {
    const [ins, status, incList] = await Promise.all([
      api.getPremiumInsights(),
      api.getOrchestratorStatus(),
      api.getIncidents(),
    ]);
    setInsights(ins);
    setOrchStatus(status);
    setIncidents(incList);
    if (!selectedIncidentId && incList[0]?.id) {
      setSelectedIncidentId(String(incList[0].id));
    }
  }

  useEffect(() => {
    load();
  }, [liveTick]);

  async function handleToggleMode() {
    if (!orchStatus) return;
    try {
      const updated = await api.setOrchestratorMode(!orchStatus.dry_run_mode);
      setOrchStatus((prev) => ({ ...prev, dry_run_mode: updated.dry_run_mode }));
      addToast?.(
        "Agent Mode Updated",
        updated.dry_run_mode ? "Switched to DRY-RUN SHADOW mode" : "Switched to LIVE AUTONOMOUS recovery",
        "info"
      );
    } catch (err) {
      addToast?.("Mode Update Failed", err.message, "error");
    }
  }

  async function handleGeneratePostmortem() {
    if (!selectedIncidentId) return;
    try {
      const pm = await api.getIncidentPostmortem(Number(selectedIncidentId));
      setPostmortem(pm);
      addToast?.("Postmortem Ready", `Synthesized report for Incident #${pm.incident_id}`, "success");
    } catch (err) {
      addToast?.("Postmortem Failed", err.message, "error");
    }
  }

  function handleDownloadPostmortem() {
    if (!postmortem) return;
    const blob = new Blob([postmortem.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `postmortem-incident-${postmortem.incident_id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const apps = insights?.applications || [];

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • AUTONOMOUS INTELLIGENCE"
        title="Autonomous Agent"
        subtitle="SLO error-budget burn rates, predictive breach forecasting, live autonomy toggle, and AI postmortems."
        actions={
          orchStatus ? (
            <button type="button" className="btn btn-primary" onClick={handleToggleMode}>
              {orchStatus.dry_run_mode ? "Mode: SHADOW (Switch to LIVE)" : "Mode: AUTONOMOUS (Switch to SHADOW)"}
            </button>
          ) : null
        }
      />

      <AnimatedContent className="grid-cards" distance={45} duration={0.65} stagger={0.08} trigger="mount">
        <div className="card">
          <div className="muted">Autonomy Mode</div>
          <div className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {orchStatus?.dry_run_mode ? "DRY-RUN SHADOW" : "LIVE AUTONOMOUS"}
          </div>
          <div className="muted">Cycles Completed: {orchStatus?.cycles_completed ?? 0}</div>
        </div>
        <div className="card">
          <div className="muted">SLO Target</div>
          <div className="kpi-value">
            <AnimatedNumber value={insights?.slo_target_percent ?? 99.5} suffix="%" />
          </div>
          <div className="muted">Error-budget baseline</div>
        </div>
        <div className="card">
          <div className="muted">Monitored Services</div>
          <div className="kpi-value">
            <AnimatedNumber value={apps.length} />
          </div>
          <div className="muted">Predictive trend models active</div>
        </div>
        <div className="card">
          <div className="muted">Active Risk Warnings</div>
          <div className="kpi-value">
            <AnimatedNumber
              value={apps.reduce((acc, a) => acc + (a.predictive_warnings?.length || 0), 0)}
            />
          </div>
          <div className="muted">Forecasted SLO / threshold alerts</div>
        </div>
      </AnimatedContent>

      <AnimatedContent distance={45} duration={0.65} delay={0.12} trigger="mount">
      <div className="card table-wrap" style={{ marginBottom: "1.25rem" }}>
        <h3>SLO Error Budgets &amp; Predictive Breach Forecasting</h3>
        <table>
          <thead>
            <tr>
              <th>Application</th>
              <th>Status</th>
              <th>Risk Score</th>
              <th>Availability</th>
              <th>Error Budget Left</th>
              <th>Burn Rate</th>
              <th>Forecast Warnings</th>
            </tr>
          </thead>
          <tbody>
            {apps.length === 0 ? (
              <tr>
                <td colSpan="7" className="muted">No applications registered yet.</td>
              </tr>
            ) : (
              apps.map((item) => (
                <tr key={item.app_id}>
                  <td><strong>{item.app_name}</strong></td>
                  <td><StatusBadge value={item.status} /></td>
                  <td><strong>{item.risk_score}/100</strong></td>
                  <td>{item.current_availability_percent}%</td>
                  <td>{item.error_budget_remaining_percent}%</td>
                  <td>{item.burn_rate}x</td>
                  <td className="muted">
                    {item.predictive_warnings.length > 0
                      ? item.predictive_warnings.join(" | ")
                      : "Stable trends (no breach predicted)"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>Automated Incident Postmortem Generator</h3>
        <div className="form-grid" style={{ marginBottom: "1rem" }}>
          <div>
            <label htmlFor="pmIncident">Select Incident</label>
            <select
              id="pmIncident"
              value={selectedIncidentId}
              onChange={(e) => setSelectedIncidentId(e.target.value)}
            >
              {incidents.length === 0 && <option value="">No incidents available</option>}
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  #{inc.id} — {inc.app_name} ({inc.fault_type} / {inc.status})
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedIncidentId}
              onClick={handleGeneratePostmortem}
            >
              Generate Postmortem
            </button>
            {postmortem && (
              <button type="button" className="btn" onClick={handleDownloadPostmortem}>
                Download .md
              </button>
            )}
          </div>
        </div>

        {postmortem && (
          <pre className="json-box" style={{ whiteSpace: "pre-wrap" }}>
            {postmortem.markdown}
          </pre>
        )}
      </div>
      </AnimatedContent>
    </div>
  );
}
