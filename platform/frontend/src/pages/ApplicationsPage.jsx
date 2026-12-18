import { useEffect, useState } from "react";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";

export default function ApplicationsPage({ addToast }) {
  const [apps, setApps] = useState([]);
  const [form, setForm] = useState({
    name: "",
    base_url: "http://target-app-primary:8001",
    health_url: "http://target-app-primary:8001/health",
    container_name: "target-app-primary",
    image: "selfheal-target-app:1.0.0",
    last_stable_image: "selfheal-target-app:1.0.0",
  });

  async function load() {
    setApps(await api.getApps());
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await api.createApp(form);
      addToast?.("Application registered", `${form.name} added to monitoring`, "success");
      setForm({ ...form, name: "" });
      load();
    } catch (err) {
      addToast?.("Registration failed", err.message, "error");
    }
  }

  async function handleDelete(id, name) {
    try {
      await api.deleteApp(id);
      addToast?.("Application removed", name, "info");
      load();
    } catch (err) {
      addToast?.("Delete failed", err.message, "error");
    }
  }

  async function handleAction(appId, action) {
    try {
      const res = await api.triggerManualAction(appId, action);
      addToast?.(
        `Action: ${action}`,
        `${res.success ? "Succeeded" : "Failed"} — ${res.details}`,
        res.success ? "success" : "error"
      );
      load();
    } catch (err) {
      addToast?.("Action failed", err.message, "error");
    }
  }

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • CONTAINER FLEET"
        title="Applications"
        subtitle="Register or remove monitored web services, inspect availability, and execute manual recovery controls."
      />

      <AnimatedContent distance={45} duration={0.65} stagger={0.09} trigger="mount">
        <div className="card" style={{ marginBottom: "1.25rem" }}>
          <h3>Register Target Application</h3>
          <form onSubmit={handleCreate} className="form-grid">
            <div>
              <label htmlFor="appName">Name</label>
              <input
                id="appName"
                required
                placeholder="target-primary"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="baseUrl">Base URL</label>
              <input
                id="baseUrl"
                required
                value={form.base_url}
                onChange={(e) => setForm({ ...form, base_url: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="healthUrl">Health Check URL</label>
              <input
                id="healthUrl"
                required
                value={form.health_url}
                onChange={(e) => setForm({ ...form, health_url: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="containerName">Container Name</label>
              <input
                id="containerName"
                required
                value={form.container_name}
                onChange={(e) => setForm({ ...form, container_name: e.target.value })}
              />
            </div>
            <button type="submit" className="btn btn-primary">Register App</button>
          </form>
        </div>

        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Container</th>
                <th>Health URL</th>
                <th>Status</th>
                <th>Availability</th>
                <th>Operations</th>
              </tr>
            </thead>
            <tbody>
              {apps.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted">No applications registered.</td>
                </tr>
              ) : (
                apps.map((app) => (
                  <tr key={app.id}>
                    <td>#{app.id}</td>
                    <td><strong>{app.name}</strong></td>
                    <td><code>{app.container_name}</code></td>
                    <td>{app.health_url}</td>
                    <td><StatusBadge value={app.status} /></td>
                    <td>{app.availability_percent}%</td>
                    <td style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => api.collectApp(app.id).then(load)}
                      >
                        Probe
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleAction(app.id, "restart_service")}
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleAction(app.id, "reconnect_db")}
                      >
                        Reconnect DB
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => handleDelete(app.id, app.name)}
                      >
                        Remove
                      </button>
                    </td>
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

