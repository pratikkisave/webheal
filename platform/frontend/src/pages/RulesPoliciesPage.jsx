import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../hooks/useAuth";

const AVAILABLE_ACTIONS = [
  "restart_service",
  "rollback",
  "scale_out",
  "clear_cache",
  "reconnect_db",
  "reroute_traffic",
];

export default function RulesPoliciesPage({ addToast }) {
  const { isAdmin } = useAuth();
  const [apps, setApps] = useState([]);
  const [rules, setRules] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [newRule, setNewRule] = useState({
    app_id: "",
    metric_name: "cpu_percent",
    operator: "gt",
    threshold_value: 85,
    consecutive_required: 3,
    severity: "HIGH",
  });

  async function load() {
    const [appList, ruleList, policyList] = await Promise.all([
      api.getApps(),
      api.getRules(),
      api.getPolicies(),
    ]);
    setApps(appList);
    setRules(ruleList);
    setPolicies(policyList);
    if (!newRule.app_id && appList[0]?.id) {
      setNewRule((prev) => ({ ...prev, app_id: appList[0].id }));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreateRule(e) {
    e.preventDefault();
    try {
      await api.createRule({
        ...newRule,
        app_id: Number(newRule.app_id),
        threshold_value: Number(newRule.threshold_value),
        consecutive_required: Number(newRule.consecutive_required),
      });
      addToast?.("Rule created", `${newRule.metric_name} rule saved`, "success");
      load();
    } catch (err) {
      addToast?.("Error", err.message, "error");
    }
  }

  async function handleToggleRule(rule) {
    await api.updateRule(rule.id, { enabled: !rule.enabled });
    load();
  }

  async function handleDeleteRule(id) {
    await api.deleteRule(id);
    addToast?.("Rule removed", `Deleted rule #${id}`, "info");
    load();
  }

  async function handlePolicySave(policy) {
    try {
      await api.updatePolicy(policy.fault_type, {
        actions: policy.actions,
        cooldown_seconds: Number(policy.cooldown_seconds),
        max_attempts: Number(policy.max_attempts),
        enabled: policy.enabled,
      });
      addToast?.("Policy updated", `${policy.fault_type} policy saved`, "success");
      load();
    } catch (err) {
      addToast?.("Error", err.message, "error");
    }
  }

  function updatePolicyField(faultType, patch) {
    setPolicies((prev) =>
      prev.map((p) => (p.fault_type === faultType ? { ...p, ...patch } : p))
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Rules &amp; Policies</h1>
          <div className="muted">
            Configure threshold detection rules and fault-to-recovery action mappings{" "}
            {!isAdmin && "(Read-Only Viewer Mode)"}
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="card" style={{ marginBottom: "1.25rem" }}>
          <h3>Add Threshold Rule</h3>
          <form onSubmit={handleCreateRule} className="form-grid">
            <div>
              <label>Application</label>
              <select
                value={newRule.app_id}
                onChange={(e) => setNewRule({ ...newRule, app_id: e.target.value })}
                required
              >
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label>Metric</label>
              <select
                value={newRule.metric_name}
                onChange={(e) => setNewRule({ ...newRule, metric_name: e.target.value })}
              >
                <option value="cpu_percent">cpu_percent</option>
                <option value="memory_percent">memory_percent</option>
                <option value="response_time_ms">response_time_ms</option>
                <option value="error_rate">error_rate</option>
                <option value="disk_percent">disk_percent</option>
                <option value="health_ok">health_ok</option>
                <option value="db_connected">db_connected</option>
              </select>
            </div>
            <div>
              <label>Operator</label>
              <select
                value={newRule.operator}
                onChange={(e) => setNewRule({ ...newRule, operator: e.target.value })}
              >
                <option value="gt">&gt;</option>
                <option value="gte">&gt;=</option>
                <option value="lt">&lt;</option>
                <option value="eq">==</option>
              </select>
            </div>
            <div>
              <label>Threshold</label>
              <input
                type="number"
                step="any"
                value={newRule.threshold_value}
                onChange={(e) => setNewRule({ ...newRule, threshold_value: e.target.value })}
              />
            </div>
            <div>
              <label>Consecutive Checks</label>
              <input
                type="number"
                min="1"
                value={newRule.consecutive_required}
                onChange={(e) => setNewRule({ ...newRule, consecutive_required: e.target.value })}
              />
            </div>
            <div>
              <label>Severity</label>
              <select
                value={newRule.severity}
                onChange={(e) => setNewRule({ ...newRule, severity: e.target.value })}
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary">Add Rule</button>
          </form>
        </div>
      )}

      <div className="card table-wrap" style={{ marginBottom: "1.25rem" }}>
        <h3>Detection Threshold Rules</h3>
        <table>
          <thead>
            <tr>
              <th>App ID</th>
              <th>Metric</th>
              <th>Condition</th>
              <th>Consecutive</th>
              <th>Severity</th>
              <th>Enabled</th>
              {isAdmin && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>#{r.app_id}</td>
                <td><code>{r.metric_name}</code></td>
                <td>{r.operator} {r.threshold_value}</td>
                <td>{r.consecutive_required}</td>
                <td>{r.severity}</td>
                <td>{r.enabled ? "Yes" : "No"}</td>
                {isAdmin && (
                  <td style={{ display: "flex", gap: "0.4rem" }}>
                    <button type="button" className="btn btn-sm" onClick={() => handleToggleRule(r)}>
                      {r.enabled ? "Disable" : "Enable"}
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteRule(r.id)}>
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card table-wrap">
        <h3>Recovery Policies (Fault Type → Ordered Actions)</h3>
        <table>
          <thead>
            <tr>
              <th>Fault Type</th>
              <th>Ordered Actions (comma-separated)</th>
              <th>Cooldown (s)</th>
              <th>Max Attempts</th>
              <th>Enabled</th>
              {isAdmin && <th>Save</th>}
            </tr>
          </thead>
          <tbody>
            {policies.map((p) => (
              <tr key={p.fault_type}>
                <td><code>{p.fault_type}</code></td>
                <td>
                  <input
                    disabled={!isAdmin}
                    value={Array.isArray(p.actions) ? p.actions.join(", ") : ""}
                    onChange={(e) =>
                      updatePolicyField(p.fault_type, {
                        actions: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    title={`Valid actions: ${AVAILABLE_ACTIONS.join(", ")}`}
                  />
                </td>
                <td style={{ width: "110px" }}>
                  <input
                    type="number"
                    disabled={!isAdmin}
                    value={p.cooldown_seconds}
                    onChange={(e) =>
                      updatePolicyField(p.fault_type, { cooldown_seconds: e.target.value })
                    }
                  />
                </td>
                <td style={{ width: "110px" }}>
                  <input
                    type="number"
                    min="1"
                    disabled={!isAdmin}
                    value={p.max_attempts}
                    onChange={(e) =>
                      updatePolicyField(p.fault_type, { max_attempts: e.target.value })
                    }
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    style={{ width: "auto" }}
                    disabled={!isAdmin}
                    checked={p.enabled}
                    onChange={(e) =>
                      updatePolicyField(p.fault_type, { enabled: e.target.checked })
                    }
                  />
                </td>
                {isAdmin && (
                  <td>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handlePolicySave(p)}
                    >
                      Save
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

