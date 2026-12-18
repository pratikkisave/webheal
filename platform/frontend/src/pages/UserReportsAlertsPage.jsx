import { useEffect, useState } from "react";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import ModuleHero from "../components/ModuleHero";

export default function UserReportsAlertsPage({ addToast, liveTick }) {
  const [summary, setSummary] = useState(null);
  const [alerts, setAlerts] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([api.getUserSlaSummary(), api.getUserAlertSettings()]).then(([s, a]) => {
      setSummary(s);
      setAlerts(a);
    });
  }, [liveTick]);

  async function handleSaveAlerts(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.updateUserAlertSettings(alerts);
      setAlerts(updated);
      addToast?.("Saved", "Your personal alert channels were updated.", "success");
    } catch (err) {
      addToast?.("Save Failed", err.message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestAlert() {
    try {
      const res = await api.sendUserTestAlert();
      addToast?.(
        "Test Alert Sent",
        res.dispatched.map((d) => `${d.channel}: ${d.status}`).join(" | ") || "Logged",
        "info"
      );
    } catch (err) {
      addToast?.("Alert Failed", err.message, "error");
    }
  }

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • SLA & CHANNELS"
        title="SLA & Alerts"
        subtitle="Availability telemetry for your monitored websites and personal Email, Slack, and Telegram alert routing."
        actions={
          <button type="button" className="btn btn-primary" onClick={handleTestAlert}>
            Send Test Alert
          </button>
        }
      />

      <AnimatedContent className="grid-cards" distance={45} duration={0.65} stagger={0.08} trigger="mount">
        <div className="card">
          <div className="muted">My Availability SLA</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.availability_percent ?? 100} suffix="%" />
          </div>
        </div>
        <div className="card">
          <div className="muted">Auto-Recovered</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.auto_recovery_percent ?? 0} suffix="%" />
          </div>
          <div className="muted">
            {summary?.auto_recovered_count ?? 0} / {summary?.total_incidents ?? 0} incidents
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
      </AnimatedContent>

      {alerts && (
        <form onSubmit={handleSaveAlerts} className="card" style={{ marginBottom: "1.25rem" }}>
          <h3>Personal Alert Channels</h3>
          <div className="form-grid" style={{ marginBottom: "1rem" }}>
            <label style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={alerts.email_enabled}
                onChange={(e) => setAlerts({ ...alerts, email_enabled: e.target.checked })}
              />
              Email Alerts
            </label>
            <label style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={alerts.slack_enabled}
                onChange={(e) => setAlerts({ ...alerts, slack_enabled: e.target.checked })}
              />
              Slack Webhook
            </label>
            <label style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={alerts.telegram_enabled}
                onChange={(e) => setAlerts({ ...alerts, telegram_enabled: e.target.checked })}
              />
              Telegram Bot
            </label>
          </div>
          <div className="form-grid">
            <div>
              <label htmlFor="userEmailAlert">Notification Email</label>
              <input
                id="userEmailAlert"
                value={alerts.notify_email}
                onChange={(e) => setAlerts({ ...alerts, notify_email: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="userSlackWebhook">Slack Webhook URL</label>
              <input
                id="userSlackWebhook"
                placeholder="https://hooks.slack.com/services/..."
                value={alerts.slack_webhook_url}
                onChange={(e) => setAlerts({ ...alerts, slack_webhook_url: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="userTelegramId">Telegram Chat ID</label>
              <input
                id="userTelegramId"
                placeholder="123456789"
                value={alerts.telegram_chat_id}
                onChange={(e) => setAlerts({ ...alerts, telegram_chat_id: e.target.value })}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save Alert Preferences"}
            </button>
          </div>
        </form>
      )}

      <div className="card table-wrap">
        <h3>Per-Website Availability Breakdown</h3>
        <table>
          <thead>
            <tr>
              <th>Website</th>
              <th>Status</th>
              <th>Healthy Checks</th>
              <th>Total Checks</th>
              <th>Uptime %</th>
            </tr>
          </thead>
          <tbody>
            {(summary?.per_app || []).length === 0 ? (
              <tr>
                <td colSpan="5" className="muted">No websites monitored yet.</td>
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
    </div>
  );
}
