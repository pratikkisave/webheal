import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";

export default function IncidentsPage({ liveTick, onAskAdvisor }) {
  const [incidents, setIncidents] = useState([]);
  const [apps, setApps] = useState([]);
  const [filters, setFilters] = useState({ status: "", fault_type: "", app_id: "" });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  async function load() {
    const [incList, appList] = await Promise.all([
      api.getIncidents(filters),
      api.getApps(),
    ]);
    setIncidents(incList);
    setApps(appList);
  }

  useEffect(() => {
    load();
  }, [filters, liveTick]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") setSelected(null);
    }
    if (selected) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  async function openDetail(id) {
    const detail = await api.getIncidentDetail(id);
    setSelected(detail);
  }

  const visibleIncidents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return incidents;
    return incidents.filter(
      (inc) =>
        String(inc.app_name || "").toLowerCase().includes(q) ||
        String(inc.fault_type || "").toLowerCase().includes(q) ||
        String(inc.resolved_by_action || "").toLowerCase().includes(q) ||
        String(inc.id).includes(q)
    );
  }, [incidents, search]);

  const counts = useMemo(() => {
    let active = 0;
    let resolved = 0;
    let escalated = 0;
    for (const inc of visibleIncidents) {
      if (inc.status === "RESOLVED") resolved += 1;
      else if (inc.status === "ESCALATED") escalated += 1;
      else active += 1;
    }
    return { total: visibleIncidents.length, active, resolved, escalated };
  }, [visibleIncidents]);

  async function copyIncidentSummary(detail) {
    const lines = [
      `# Incident #${detail.id} — ${detail.app_name}`,
      `- Fault Type: ${detail.fault_type}`,
      `- Severity: ${detail.severity}`,
      `- Status: ${detail.status}`,
      `- Action Taken: ${detail.resolved_by_action || "Pending"}`,
      `- MTTD / MTTR: ${detail.mttd_seconds ?? "-"}s / ${detail.mttr_seconds ?? "-"}s`,
      "",
      "## Timeline",
      ...(detail.timeline || []).map(
        (step) => `- [${step.stage}] (${new Date(step.timestamp).toISOString()}) ${step.summary}`
      ),
    ];
    try {
      await navigator.clipboard?.writeText(lines.join("\n"));
      setCopiedId(detail.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • INCIDENT TRIAGE"
        title="Incidents"
        subtitle="Enterprise fault lifecycle audit with root-cause evidence, MTTR telemetry, and AI Copilot remediation."
        actions={
          (filters.status || filters.fault_type || filters.app_id || search) ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setFilters({ status: "", fault_type: "", app_id: "" });
                setSearch("");
              }}
            >
              Reset Filters
            </button>
          ) : null
        }
      />

      <AnimatedContent className="grid-cards" distance={45} duration={0.65} stagger={0.08} trigger="mount">
        <div className="card">
          <div className="muted">Matched Incidents</div>
          <div className="kpi-value">{counts.total}</div>
        </div>
        <div className="card">
          <div className="muted">Active / Recovering</div>
          <div className="kpi-value">{counts.active}</div>
        </div>
        <div className="card">
          <div className="muted">Auto-Resolved</div>
          <div className="kpi-value">{counts.resolved}</div>
        </div>
        <div className="card">
          <div className="muted">Escalated</div>
          <div className="kpi-value">{counts.escalated}</div>
        </div>
      </AnimatedContent>

      <div className="card" style={{ marginBottom: "1rem" }}>
        <div className="form-grid">
          <div>
            <label htmlFor="filterSearch">Search</label>
            <input
              id="filterSearch"
              type="search"
              placeholder="App, fault type, action, #id..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="filterStatus">Status</label>
            <select
              id="filterStatus"
              value={filters.status}
              onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            >
              <option value="">All</option>
              <option value="OPEN">OPEN</option>
              <option value="RECOVERING">RECOVERING</option>
              <option value="RESOLVED">RESOLVED</option>
              <option value="ESCALATED">ESCALATED</option>
            </select>
          </div>
          <div>
            <label htmlFor="filterFault">Fault Type</label>
            <select
              id="filterFault"
              value={filters.fault_type}
              onChange={(e) => setFilters({ ...filters, fault_type: e.target.value })}
            >
              <option value="">All</option>
              <option value="crash">crash</option>
              <option value="hang">hang</option>
              <option value="memory_leak">memory_leak</option>
              <option value="overload">overload</option>
              <option value="db_failure">db_failure</option>
              <option value="bad_deployment">bad_deployment</option>
            </select>
          </div>
          <div>
            <label htmlFor="filterApp">Application</label>
            <select
              id="filterApp"
              value={filters.app_id}
              onChange={(e) => setFilters({ ...filters, app_id: e.target.value })}
            >
              <option value="">All</option>
              {apps.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="card table-wrap" style={{ marginBottom: "1.25rem" }}>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>App</th>
              <th>Fault Type</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Action Taken</th>
              <th>MTTD / MTTR</th>
              <th>Detected At</th>
              <th>Investigation</th>
            </tr>
          </thead>
          <tbody>
            {visibleIncidents.length === 0 ? (
              <tr>
                <td colSpan="9" className="muted">No incidents matching current filters.</td>
              </tr>
            ) : (
              visibleIncidents.map((inc) => (
                <tr key={inc.id}>
                  <td>#{inc.id}</td>
                  <td><strong>{inc.app_name}</strong></td>
                  <td><code>{inc.fault_type}</code></td>
                  <td><StatusBadge value={inc.severity} /></td>
                  <td><StatusBadge value={inc.status} /></td>
                  <td>{inc.resolved_by_action || "-"}</td>
                  <td>
                    {inc.mttd_seconds ?? "-"}s / {inc.mttr_seconds ?? "-"}s
                  </td>
                  <td>{new Date(inc.detected_at).toLocaleString()}</td>
                  <td style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => openDetail(inc.id)}
                    >
                      Inspect
                    </button>
                    {inc.status !== "RESOLVED" && onAskAdvisor && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onAskAdvisor(inc)}
                      >
                        AI Advisor
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected &&
        createPortal(
          <div
            className="drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Incident #${selected.id} investigation`}
            onClick={() => setSelected(null)}
          >
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <div style={{ fontWeight: 700, fontSize: "1.02rem" }}>
                  Incident #{selected.id} — {selected.app_name}
                </div>
                <div className="muted" style={{ fontSize: "0.78rem" }}>
                  Root Cause: <code>{selected.fault_type}</code>
                </div>
              </div>
              <div style={{ display: "flex", gap: "0.4rem" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => copyIncidentSummary(selected)}
                >
                  {copiedId === selected.id ? "Copied" : "Copy Report"}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
                  Close
                </button>
              </div>
            </div>

            <div className="drawer-body">
              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                <StatusBadge value={selected.severity} />
                <StatusBadge value={selected.status} />
                <span className="kbd-hint">MTTD {selected.mttd_seconds ?? "-"}s</span>
                <span className="kbd-hint">MTTR {selected.mttr_seconds ?? "-"}s</span>
                {selected.resolved_by_action && (
                  <span className="kbd-hint">Action: {selected.resolved_by_action}</span>
                )}
              </div>

              {typeof selected.diagnosis_confidence === "number" && (
                <div className="meter-row">
                  <div className="meter-label">
                    <span className="muted">Diagnosis Confidence</span>
                    <strong>{Math.round(selected.diagnosis_confidence * 100)}%</strong>
                  </div>
                  <div className="meter-track">
                    <div
                      className="meter-fill"
                      style={{ width: `${Math.round(selected.diagnosis_confidence * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              {selected.status !== "RESOLVED" && onAskAdvisor && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    onAskAdvisor(selected);
                    setSelected(null);
                  }}
                >
                  Escalate to Gemini AI Error Advisor
                </button>
              )}

              <div>
                <h3 style={{ margin: "0 0 0.5rem" }}>MAPE-K Recovery Timeline</h3>
                <div className="timeline">
                  {selected.timeline.map((step, idx) => (
                    <div key={idx} className="timeline-item">
                      <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
                        <StatusBadge value={step.stage} />
                        <span className="muted">{new Date(step.timestamp).toLocaleString()}</span>
                      </div>
                      <div style={{ marginTop: "0.25rem", fontWeight: 500 }}>{step.summary}</div>
                      <pre className="json-box">{JSON.stringify(step.evidence, null, 2)}</pre>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
}
