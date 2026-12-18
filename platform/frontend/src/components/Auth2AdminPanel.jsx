import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import MaskedHeading from "./MaskedHeading";
import "./Auth2AdminPanel.css";

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1H12v2.98h5.35c-.24 1.38-1.46 4.04-5.35 4.04-3.22 0-5.85-2.67-5.85-5.96s2.63-5.96 5.85-5.96c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.69 3.63 14.55 2.7 12 2.7 6.86 2.7 2.7 6.86 2.7 12s4.16 9.3 9.3 9.3c5.37 0 8.93-3.77 8.93-9.08 0-.61-.07-1.08-.18-1.12z"
      />
    </svg>
  );
}

function GithubIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}

export default function Auth2AdminPanel({ onClose, onSuccess, addToast }) {
  const { login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState({ google_enabled: false, dev_google_auth_enabled: false });

  useEffect(() => {
    api
      .getAuthProviders()
      .then((p) => {
        if (p) setProviders(p);
      })
      .catch(() => {});
  }, []);

  async function handleAdminSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await login(email, password, "admin");
      addToast?.("Admin Authenticated", "Switched to HEALX AI Admin Control Panel.", "success");
      onSuccess?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleOAuthClick(providerLabel) {
    setError("");
    if (providerLabel === "Google" && providers.google_enabled && window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
      return;
    }
    setError(
      `${providerLabel} Admin SSO is disabled in local policy. Sign in with verified Admin email & password below.`
    );
  }

  return (
    <div className="auth2-shell" onClick={(e) => e.stopPropagation()}>
      <div className="auth2-form-pane">
        <div className="auth2-top">
          <div className="brand" style={{ padding: 0 }}>
            <span className="brand-dot is-live" />
            <span>HEALX AI</span>
          </div>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            <button type="button" className="btn btn-sm" onClick={toggleTheme}>
              {theme === "dark" ? "Light" : "Dark"}
            </button>
            {onClose && (
              <button type="button" className="btn btn-sm" onClick={onClose}>
                Close
              </button>
            )}
          </div>
        </div>

        <div>
          <h1 className="auth2-title">Admin Sign In</h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.86rem" }}>
            Restricted authentication for MAPE-K orchestration, policies, users, and incident audit controls.
          </p>
        </div>

        <div className="auth2-oauth-grid">
          <button
            type="button"
            className="btn auth2-oauth-btn"
            onClick={() => handleOAuthClick("Google")}
          >
            <GoogleIcon />
            <span>Google SSO</span>
          </button>
          <button
            type="button"
            className="btn auth2-oauth-btn"
            onClick={() => handleOAuthClick("GitHub Enterprise")}
          >
            <GithubIcon />
            <span>GitHub SSO</span>
          </button>
        </div>

        <div className="auth-divider">or continue with email</div>

        <form onSubmit={handleAdminSubmit} style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
          <div>
            <label htmlFor="adminAuthEmail">Admin Email</label>
            <input
              id="adminAuthEmail"
              type="email"
              required
              autoFocus
              placeholder="admin@healx.ai"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="adminAuthPassword">Password</label>
            <input
              id="adminAuthPassword"
              type="password"
              required
              placeholder="Enter admin password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--text-primary)" }}>
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Verifying Credentials..." : "Sign In to Admin Panel →"}
          </button>
        </form>
      </div>

      <div className="auth2-showcase" aria-hidden="true">
        <div className="auth2-showcase-mesh" />
        <div style={{ position: "relative", zIndex: 1 }}>
          <span className="badge">ZERO-TRUST ADMIN PLANE</span>
          <div style={{ marginTop: "0.85rem" }}>
            <MaskedHeading
              text="HEALX AI"
              tag="div"
              mediaType="image"
              src="/healx-mesh.svg"
              fillScale={1.25}
              parallax={20}
              reveal="none"
              trigger="mount"
              spotlight
              spotlightRadius={140}
              outline
              outlineWidth={1}
              align="left"
              textScale={0.14}
              className="healx-module-hero-title"
            />
          </div>
          <p className="muted" style={{ marginTop: "0.5rem", fontSize: "0.84rem" }}>
            Enterprise SRE governance protected by signed JWT authentication.
          </p>
        </div>

        <div className="auth2-feature-list">
          <div className="auth2-feature-item">
            <div style={{ fontWeight: 700, fontSize: "0.82rem" }}>Strict Admin Isolation</div>
            <div className="muted" style={{ fontSize: "0.74rem" }}>
              Admin routes &amp; mutations reject unauthenticated or viewer tokens.
            </div>
          </div>
          <div className="auth2-feature-item">
            <div style={{ fontWeight: 700, fontSize: "0.82rem" }}>Autonomous MAPE-K Control</div>
            <div className="muted" style={{ fontSize: "0.74rem" }}>
              Manage rules, Docker restarts, rollbacks, and live incident triage.
            </div>
          </div>
          <div className="auth2-feature-item">
            <div style={{ fontWeight: 700, fontSize: "0.82rem" }}>Full Platform Visibility</div>
            <div className="muted" style={{ fontSize: "0.74rem" }}>
              Inspect user URL probe logs, plans, and SLA reliability metrics.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
