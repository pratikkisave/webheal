import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import { AboutUsContent } from "./AboutUsPage";

const DEVICE_GOOGLE_ACCOUNTS_KEY = "selfheal_device_google_accounts";
const DEFAULT_PROBE_URL_KEY = "selfheal_default_probe_url";

const VALID_TABS = new Set(["profile", "security", "notifications", "preferences", "about"]);

export default function UserSettingsPage({ addToast, initialTab = "profile" }) {
  const { user, plan, updateUserProfile, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const isPaid = plan === "pro" || plan === "enterprise";

  const requestedTab = searchParams.get("tab") || initialTab;
  const [tab, setTab] = useState(() =>
    VALID_TABS.has(requestedTab) ? requestedTab : "profile"
  );
  const [me, setMe] = useState(null);
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [profileBusy, setProfileBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [alerts, setAlerts] = useState(null);
  const [alertsBusy, setAlertsBusy] = useState(false);

  const [defaultUrl, setDefaultUrl] = useState(
    () => localStorage.getItem(DEFAULT_PROBE_URL_KEY) || "http://127.0.0.1:8001"
  );
  const [savedGoogleCount, setSavedGoogleCount] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(DEVICE_GOOGLE_ACCOUNTS_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    const queryTab = searchParams.get("tab");
    if (queryTab && VALID_TABS.has(queryTab)) {
      setTab(queryTab);
    } else if (VALID_TABS.has(initialTab) && initialTab !== "profile") {
      setTab(initialTab);
    }
  }, [initialTab, searchParams]);

  function selectTab(nextTab) {
    setTab(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    if (nextTab === "profile") {
      nextParams.delete("tab");
    } else {
      nextParams.set("tab", nextTab);
    }
    setSearchParams(nextParams, { replace: true });
  }

  useEffect(() => {
    api
      .getUserProfile()
      .then((res) => {
        if (res) {
          setMe(res);
          setFullName(res.full_name || user?.full_name || "");
          updateUserProfile({ full_name: res.full_name, plan: res.plan });
        }
      })
      .catch(() => {});

    api
      .getUserAlertSettings()
      .then((res) => {
        if (res) setAlerts(res);
      })
      .catch(() => {});
  }, []);

  async function handleSaveProfile(e) {
    e.preventDefault();
    setProfileBusy(true);
    try {
      const updated = await api.updateUserProfile(fullName.trim());
      setMe(updated);
      updateUserProfile({ full_name: updated.full_name, plan: updated.plan });
      addToast?.("Profile Saved", "Display name updated successfully.", "success");
    } catch (err) {
      addToast?.("Profile Error", err.message, "error");
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      addToast?.("Password Mismatch", "New password and confirmation do not match.", "error");
      return;
    }
    setPasswordBusy(true);
    try {
      await api.changeUserPassword(currentPassword || null, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      addToast?.("Password Updated", "Your account password has been saved.", "success");
    } catch (err) {
      addToast?.("Password Error", err.message, "error");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSaveAlerts(e) {
    e.preventDefault();
    if (!alerts) return;
    setAlertsBusy(true);
    try {
      const saved = await api.updateUserAlertSettings(alerts);
      setAlerts(saved);
      addToast?.("Notification Settings Saved", "Alert and OTP email preferences updated.", "success");
    } catch (err) {
      addToast?.("Save Failed", err.message, "error");
    } finally {
      setAlertsBusy(false);
    }
  }

  async function handleTestAlert() {
    try {
      const res = await api.sendUserTestAlert();
      addToast?.(
        "Test Notification Sent",
        res.dispatched.map((d) => `${d.channel}: ${d.status}`).join(" | "),
        "info"
      );
    } catch (err) {
      addToast?.("Test Alert Error", err.message, "error");
    }
  }

  function handleSavePreferences(e) {
    e.preventDefault();
    localStorage.setItem(DEFAULT_PROBE_URL_KEY, defaultUrl.trim() || "http://127.0.0.1:8001");
    addToast?.("Preferences Saved", "Workspace defaults saved locally.", "success");
  }

  function handleClearDeviceGoogleAccounts() {
    localStorage.removeItem(DEVICE_GOOGLE_ACCOUNTS_KEY);
    setSavedGoogleCount(0);
    addToast?.("Cleared", "Remembered Google accounts removed from this browser.", "info");
  }

  const authProvider = me?.auth_provider || "local";

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • WORKSPACE SETTINGS"
        title="Settings"
        subtitle="Manage profile identity, password security, OTP email & alert routing, workspace preferences, and About Us / company support."
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <StatusBadge value={`PLAN: ${plan}`} />
            <StatusBadge value={authProvider} />
          </div>
        }
      />

      <AnimatedContent distance={40} duration={0.65} trigger="mount">
      <div className="filter-bar">
        <div className="chip-group" role="tablist" aria-label="User settings sections">
          {[
            { id: "profile", label: "Profile" },
            { id: "security", label: "Security & Password" },
            { id: "notifications", label: "OTP & Notifications" },
            { id: "preferences", label: "Preferences" },
            { id: "about", label: "About Us" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`chip-btn${tab === item.id ? " active" : ""}`}
              onClick={() => selectTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "profile" && (
        <div className="grid-charts">
          <form onSubmit={handleSaveProfile} className="card" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            <h3 style={{ marginBottom: "0.2rem" }}>Account Profile</h3>
            <div>
              <label htmlFor="settingsEmail">Email Address</label>
              <input id="settingsEmail" type="email" value={me?.email || user?.email || ""} disabled />
            </div>
            <div>
              <label htmlFor="settingsName">Display Name</label>
              <input
                id="settingsName"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={profileBusy}>
                {profileBusy ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </form>

          <div className="card">
            <h3>Subscription &amp; Identity</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem", fontSize: "0.86rem" }}>
              <div>
                <span className="muted">Active Monitoring Tier:</span>{" "}
                <strong style={{ textTransform: "uppercase" }}>{plan}</strong>
              </div>
              <div>
                <span className="muted">Authentication Provider:</span>{" "}
                <code>{authProvider}</code>
              </div>
              <div>
                <span className="muted">Portal Access Role:</span>{" "}
                <code>{me?.role || user?.role || "viewer"}</code>
              </div>
              <div style={{ marginTop: "0.35rem" }}>
                <Link to="/upgrade" className="btn btn-sm">
                  {isPaid ? "Manage Plan & Billing →" : "Upgrade to Pro / Enterprise →"}
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "security" && (
        <div className="grid-charts">
          <form onSubmit={handleChangePassword} className="card" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            <h3 style={{ marginBottom: "0.2rem" }}>
              {authProvider === "google" ? "Set Backup Password" : "Change Account Password"}
            </h3>
            {authProvider !== "google" && (
              <div>
                <label htmlFor="settingsCurPwd">Current Password</label>
                <input
                  id="settingsCurPwd"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
            )}
            <div>
              <label htmlFor="settingsNewPwd">New Password</label>
              <input
                id="settingsNewPwd"
                type="password"
                required
                minLength={6}
                placeholder="Min 6 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="settingsConfirmPwd">Confirm New Password</label>
              <input
                id="settingsConfirmPwd"
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={passwordBusy}>
                {passwordBusy ? "Updating..." : "Update Password"}
              </button>
            </div>
          </form>

          <div className="card">
            <h3>Device Sessions &amp; Google Sign-In</h3>
            <p className="muted">
              Remembered Google accounts on this browser: <strong>{savedGoogleCount}</strong>
            </p>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleClearDeviceGoogleAccounts}
                disabled={savedGoogleCount === 0}
              >
                Clear Remembered Google Accounts
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={logout}>
                Sign Out Current Session
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === "notifications" && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.85rem" }}>
            <div>
              <h3 style={{ margin: 0 }}>OTP Verification &amp; Alert Delivery</h3>
              <div className="muted" style={{ fontSize: "0.82rem" }}>
                Delete-app OTPs and fault notifications use your configured personal email and optional Slack/Telegram channels
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={handleTestAlert}>
              Send Test Notification
            </button>
          </div>

          {!isPaid ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div style={{ fontSize: "0.88rem" }}>
                OTP verification email: <strong>{alerts?.notify_email || user?.email}</strong>
              </div>
              <p className="muted" style={{ margin: 0 }}>
                Customizing separate notification emails, Slack webhooks, and Telegram alerts requires <strong>Pro</strong> or <strong>Enterprise</strong>.
              </p>
              <div>
                <Link to="/upgrade" className="btn btn-primary btn-sm">
                  Upgrade Plan for Multi-Channel Alerts →
                </Link>
              </div>
            </div>
          ) : alerts ? (
            <form onSubmit={handleSaveAlerts} className="form-grid">
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={Boolean(alerts.email_enabled)}
                  onChange={(e) => setAlerts({ ...alerts, email_enabled: e.target.checked })}
                />
                Email Alerts &amp; OTP
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={Boolean(alerts.slack_enabled)}
                  onChange={(e) => setAlerts({ ...alerts, slack_enabled: e.target.checked })}
                />
                Slack Webhook
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={Boolean(alerts.telegram_enabled)}
                  onChange={(e) => setAlerts({ ...alerts, telegram_enabled: e.target.checked })}
                />
                Telegram Bot
              </label>
              <div>
                <label htmlFor="settingsNotifyEmail">Notification &amp; OTP Email</label>
                <input
                  id="settingsNotifyEmail"
                  type="email"
                  value={alerts.notify_email || ""}
                  onChange={(e) => setAlerts({ ...alerts, notify_email: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="settingsSlackUrl">Slack Webhook URL</label>
                <input
                  id="settingsSlackUrl"
                  value={alerts.slack_webhook_url || ""}
                  onChange={(e) => setAlerts({ ...alerts, slack_webhook_url: e.target.value })}
                  placeholder="https://hooks.slack.com/services/..."
                />
              </div>
              <div>
                <label htmlFor="settingsTelegramId">Telegram Chat ID</label>
                <input
                  id="settingsTelegramId"
                  value={alerts.telegram_chat_id || ""}
                  onChange={(e) => setAlerts({ ...alerts, telegram_chat_id: e.target.value })}
                  placeholder="123456789"
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={alertsBusy}>
                {alertsBusy ? "Saving..." : "Save Alert Channels"}
              </button>
            </form>
          ) : (
            <p className="muted">Loading notification preferences...</p>
          )}
        </div>
      )}

      {tab === "preferences" && (
        <div className="grid-charts">
          <div className="card">
            <h3>Appearance &amp; Theme</h3>
            <p className="muted">
              Current interface theme: <strong style={{ textTransform: "uppercase" }}>{theme}</strong>
            </p>
            <button type="button" className="btn btn-sm" onClick={toggleTheme}>
              Switch to {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
          </div>

          <form onSubmit={handleSavePreferences} className="card" style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            <h3 style={{ marginBottom: "0.2rem" }}>Default Health Probe URL</h3>
            <div>
              <label htmlFor="settingsDefaultUrl">Saved Default Endpoint</label>
              <input
                id="settingsDefaultUrl"
                type="url"
                value={defaultUrl}
                onChange={(e) => setDefaultUrl(e.target.value)}
                placeholder="http://127.0.0.1:8001"
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm">
                Save Preference
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === "about" && <AboutUsContent addToast={addToast} />}
      </AnimatedContent>
    </div>
  );
}
