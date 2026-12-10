import { useEffect, useState } from "react";
import { api } from "../api/client";
import StatusBadge from "../components/StatusBadge";

export default function IncidentsPage({ liveTick, onAskAdvisor }) {
  const [incidents, setIncidents] = useState([]);
  const [apps, setApps] = useState([]);
  const [filters, setFilters] = useState({ status: "", fault_type: "", app_id: "" });
  const [selected, setSelected] = useState(null);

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

  async function openDetail(id) {
    const detail = await api.getIncidentDetail(id);
    setSelected(detail);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Incidents</h1>
          <div className="muted">Filterable fault history with full MAPE-K timeline and evidence</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: "1rem" }}>
        <div className="form-grid">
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
              <th>Timeline</th>
            </tr>
          </thead>
          <tbody>
            {incidents.length === 0 ? (
              <tr>
                <td colSpan="9" className="muted">No incidents matching current filters.</td>
              </tr>
            ) : (
              incidents.map((inc) => (
                <tr key={inc.id}>
                  <td>#{inc.id}</td>
                  <td>{inc.app_name}</td>
                  <td><code>{inc.fault_type}</code></td>
                  <td><StatusBadge value={inc.severity} /></td>
                  <td><StatusBadge value={inc.status} /></td>
                  <td>{inc.resolved_by_action || "-"}</td>
                  <td>
                    {inc.mttd_seconds ?? "-"}s / {inc.mttr_seconds ?? "-"}s
                  </td>
                  <td>{new Date(inc.detected_at).toLocaleString()}</td>
                  <td style={{ display: "flex", gap: "0.35rem" }}>
                    <button type="button" className="btn btn-sm" onClick={() => openDetail(inc.id)}>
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

      {selected && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3>
              Incident #{selected.id} — {selected.app_name} (<code>{selected.fault_type}</code>)
            </h3>
            <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>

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
      )}
    </div>
  );
}

