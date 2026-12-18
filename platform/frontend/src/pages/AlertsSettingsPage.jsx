import { useEffect, useState } from "react";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";

export default function AlertsSettingsPage({ addToast, liveTick }) {
  const [settings, setSettings] = useState(null);
  const [notifications, setNotifications] = useState([]);

  async function load() {
    const [cfg, list] = await Promise.all([
      api.getAlertSettings(),
      api.getNotifications(),
    ]);
    setSettings(cfg);
    setNotifications(list);
  }

  useEffect(() => {
    load();
  }, [liveTick]);

  async function handleSave(e) {
    e.preventDefault();
    try {
      const updated = await api.updateAlertSettings(settings);
      setSettings(updated);
      addToast?.("Saved", "Alert settings updated", "success");
    } catch (err) {
      addToast?.("Error", err.message, "error");
    }
  }

  async function handleTest() {
    try {
      const res = await api.sendTestAlert();
      addToast?.(
        "Test alert dispatched",
        res.dispatched.map((d) => `${d.channel}: ${d.status}`).join(" | "),
        "info"
      );
      load();
    } catch (err) {
      addToast?.("Error", err.message, "error");
    }
  }

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • NOTIFICATION CHANNELS"
        title="Alerts & Logs"
        subtitle="Configure SMTP Email, Slack Webhook, and Telegram alerts and review incident delivery history."
        actions={
          <button type="button" className="btn btn-primary" onClick={handleTest}>
            Send Test Alert
          </button>
        }
      />

      <AnimatedContent distance={45} duration={0.65} stagger={0.09} trigger="mount">
      {settings && (
        <form onSubmit={handleSave} className="card" style={{ marginBottom: "1.25rem" }}>
          <h3>Channel &amp; Trigger Configuration</h3>
          <div className="form-grid" style={{ marginBottom: "1rem" }}>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.email_enabled}
                onChange={(e) => setSettings({ ...settings, email_enabled: e.target.checked })}
              />
              SMTP Email Enabled
            </label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.slack_enabled}
                onChange={(e) => setSettings({ ...settings, slack_enabled: e.target.checked })}
              />
              Slack Webhook Enabled
            </label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.telegram_enabled}
                onChange={(e) => setSettings({ ...settings, telegram_enabled: e.target.checked })}
              />
              Telegram Bot Enabled
            </label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.notify_on_detect}
                onChange={(e) => setSettings({ ...settings, notify_on_detect: e.target.checked })}
              />
              Notify on Detection
            </label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.notify_on_resolve}
                onChange={(e) => setSettings({ ...settings, notify_on_resolve: e.target.checked })}
              />
              Notify on Resolution
            </label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={settings.notify_on_escalate}
                onChange={(e) => setSettings({ ...settings, notify_on_escalate: e.target.checked })}
              />
              Notify on Escalation
            </label>
          </div>

          <div className="form-grid">
            <div>
              <label htmlFor="adminEmail">Admin Email</label>
              <input
                id="adminEmail"
                value={settings.admin_email}
                onChange={(e) => setSettings({ ...settings, admin_email: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="slackWebhook">Slack Webhook URL</label>
              <input
                id="slackWebhook"
                value={settings.slack_webhook_url}
                onChange={(e) => setSettings({ ...settings, slack_webhook_url: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="telegramChat">Telegram Chat ID</label>
              <input
                id="telegramChat"
                value={settings.telegram_chat_id}
                onChange={(e) => setSettings({ ...settings, telegram_chat_id: e.target.value })}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Save Settings
            </button>
          </div>
        </form>
      )}

      <div className="card table-wrap">
        <h3>Notification Delivery History</h3>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Event</th>
              <th>Channel</th>
              <th>Recipient</th>
              <th>Status</th>
              <th>Message / Note</th>
            </tr>
          </thead>
          <tbody>
            {notifications.length === 0 ? (
              <tr>
                <td colSpan="6" className="muted">No notifications sent yet.</td>
              </tr>
            ) : (
              notifications.map((n) => (
                <tr key={n.id}>
                  <td>{new Date(n.created_at).toLocaleString()}</td>
                  <td><code>{n.event_type}</code></td>
                  <td>{n.channel}</td>
                  <td>{n.recipient || "-"}</td>
                  <td><StatusBadge value={n.status} /></td>
                  <td className="muted">{n.error || n.message.split("\n")[0]}</td>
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

