import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";

const DEVICE_GOOGLE_ACCOUNTS_KEY = "selfheal_device_google_accounts";

function readDeviceGoogleAccounts() {
  try {
    const raw = localStorage.getItem(DEVICE_GOOGLE_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDeviceGoogleAccount(email, fullName) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return [];
  const label = String(fullName || normalized.split("@")[0]).trim();
  const existing = readDeviceGoogleAccounts().filter((a) => a.email !== normalized);
  const next = [{ email: normalized, full_name: label }, ...existing].slice(0, 6);
  localStorage.setItem(DEVICE_GOOGLE_ACCOUNTS_KEY, JSON.stringify(next));
  return next;
}

function removeDeviceGoogleAccount(email) {
  const next = readDeviceGoogleAccounts().filter((a) => a.email !== email);
  localStorage.setItem(DEVICE_GOOGLE_ACCOUNTS_KEY, JSON.stringify(next));
  return next;
}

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

export default function LoginPage({ addToast, embedded = false, adminOnly = false, onClose, onSuccess }) {
  const { login, loginWithGoogle } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [portal, setPortal] = useState(adminOnly ? "admin" : "user"); // "user" | "admin"
  const [userAuthMode, setUserAuthMode] = useState("login"); // "login" | "register"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [providers, setProviders] = useState({
    google_enabled: false,
    google_client_id: "",
    dev_google_auth_enabled: false,
  });
  const [showGoogleChooser, setShowGoogleChooser] = useState(false);
  const [showAddGoogleForm, setShowAddGoogleForm] = useState(false);
  const [deviceAccounts, setDeviceAccounts] = useState(() => readDeviceGoogleAccounts());
  const [googleEmail, setGoogleEmail] = useState("");
  const [googleName, setGoogleName] = useState("");
  const tokenClientRef = useRef(null);

  useEffect(() => {
    api
      .getAuthProviders()
      .then((p) => {
        if (p) setProviders(p);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (portal !== "user" || !providers.google_enabled || !providers.google_client_id) {
      return undefined;
    }
    let cancelled = false;
    function initGsi() {
      if (cancelled || !window.google?.accounts) return;
      if (window.google.accounts.id) {
        window.google.accounts.id.initialize({
          client_id: providers.google_client_id,
          use_fedcm_for_prompt: true,
          callback: async (response) => {
            try {
              const res = await loginWithGoogle({ id_token: response.credential });
              setDeviceAccounts(saveDeviceGoogleAccount(res.email, res.full_name));
              addToast?.("Signed In", "Welcome via Google Sign-In", "success");
              navigate("/");
            } catch (err) {
              setError(err.message);
            }
          },
        });
        window.google.accounts.id.prompt();
      }
      if (window.google.accounts.oauth2) {
        tokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
          client_id: providers.google_client_id,
          scope: "openid email profile",
          prompt: "select_account",
          callback: async (tokenResponse) => {
            if (tokenResponse?.error || !tokenResponse?.access_token) {
              setError(tokenResponse?.error_description || "Google sign-in was cancelled.");
              setBusy(false);
              return;
            }
            try {
              const res = await loginWithGoogle({ access_token: tokenResponse.access_token });
              setDeviceAccounts(saveDeviceGoogleAccount(res.email, res.full_name));
              addToast?.("Signed In", "Welcome via Google Sign-In", "success");
              navigate("/");
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          },
          error_callback: () => {
            setBusy(false);
          },
        });
      }
    }

    if (window.google?.accounts) {
      initGsi();
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = initGsi;
      document.head.appendChild(script);
    }

    return () => {
      cancelled = true;
    };
  }, [portal, providers]);

  function selectPortal(nextPortal) {
    setPortal(nextPortal);
    setError("");
    setShowGoogleChooser(false);
    setShowAddGoogleForm(false);
    if (nextPortal === "admin") {
      setUserAuthMode("login");
    }
  }

  function handleContinueWithGoogleClick() {
    setError("");
    if (providers.google_enabled) {
      if (tokenClientRef.current) {
        setBusy(true);
        tokenClientRef.current.requestAccessToken({ prompt: "select_account" });
        return;
      }
      if (window.google?.accounts?.id) {
        window.google.accounts.id.prompt();
        return;
      }
      setError("Google Sign-In library is still loading. Please try again.");
      return;
    }
    if (!providers.dev_google_auth_enabled) {
      setError("Set GOOGLE_CLIENT_ID in .env to enable Continue with Google.");
      return;
    }
    const saved = readDeviceGoogleAccounts();
    setDeviceAccounts(saved);
    setShowAddGoogleForm(saved.length === 0);
    setShowGoogleChooser(true);
  }

  async function signInWithDeviceGoogleAccount(accountEmail, accountName) {
    setError("");
    setBusy(true);
    try {
      const res = await loginWithGoogle({
        email: accountEmail,
        full_name: accountName || undefined,
      });
      setDeviceAccounts(saveDeviceGoogleAccount(res.email, res.full_name));
      setShowGoogleChooser(false);
      addToast?.("Signed In", `Signed in as ${res.email}`, "success");
      onSuccess ? onSuccess() : navigate("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (portal === "user" && userAuthMode === "register") {
        await api.register(email, password, fullName || "Web User");
        addToast?.("Account Created", "Signing into User Portal...", "success");
      }
      await login(email, password, portal);
      onSuccess ? onSuccess() : navigate("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDevGoogleSubmit(e) {
    e.preventDefault();
    await signInWithDeviceGoogleAccount(googleEmail, googleName);
  }

  const isUser = portal === "user";

  const cardContent = (
      <div className="card login-card" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "1rem",
          }}
        >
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

        {!adminOnly && (
          <div className="segmented-tabs" role="tablist" aria-label="Portal selection">
            <button
              type="button"
              role="tab"
              aria-selected={isUser}
              className={`segmented-tab${isUser ? " active" : ""}`}
              onClick={() => selectPortal("user")}
            >
              User
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isUser}
              className={`segmented-tab${!isUser ? " active" : ""}`}
              onClick={() => selectPortal("admin")}
            >
              Admin
            </button>
          </div>
        )}

        {isUser && (
          <div className="segmented-tabs" role="tablist" aria-label="User auth mode">
            <button
              type="button"
              role="tab"
              aria-selected={userAuthMode === "login"}
              className={`segmented-tab${userAuthMode === "login" ? " active" : ""}`}
              onClick={() => {
                setUserAuthMode("login");
                setError("");
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={userAuthMode === "register"}
              className={`segmented-tab${userAuthMode === "register" ? " active" : ""}`}
              onClick={() => {
                setUserAuthMode("register");
                setError("");
              }}
            >
              Register
            </button>
          </div>
        )}

        <h1 style={{ fontSize: "1.25rem", margin: "0 0 0.25rem" }}>
          {isUser
            ? userAuthMode === "register"
              ? "Create User Account"
              : "User Sign In"
            : "Admin Sign In"}
        </h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: "1rem" }}>
          {isUser
            ? "Check web application health & upgrade to Premium."
            : "Access MAPE-K monitoring, user activity & incidents."}
        </p>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}
        >
          {isUser && userAuthMode === "register" && (
            <div>
              <label htmlFor="fullName">Name</label>
              <input
                id="fullName"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
              />
            </div>
          )}

          <div>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              required
              placeholder={isUser ? "you@example.com" : "admin@example.com"}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              required
              minLength={userAuthMode === "register" ? 6 : undefined}
              placeholder={userAuthMode === "register" ? "Min 6 characters" : "Password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div style={{ color: "var(--text-primary)", fontSize: "0.85rem", fontWeight: 600 }}>
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy
              ? "Please wait..."
              : isUser && userAuthMode === "register"
              ? "Register & Continue"
              : "Sign In"}
          </button>
        </form>

        {isUser && (
          <>
            <div className="auth-divider">or</div>

            <button
              type="button"
              className="btn"
              style={{ width: "100%" }}
              disabled={busy}
              onClick={handleContinueWithGoogleClick}
            >
              <GoogleIcon />
              <span>Continue with Google</span>
            </button>

            {showGoogleChooser && providers.dev_google_auth_enabled && (
              <div
                className="google-chooser-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Choose an account"
              >
                <div className="card google-chooser-modal">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "0.35rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 700 }}>
                      <GoogleIcon />
                      <span>Sign in with Google</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setShowGoogleChooser(false);
                        setError("");
                      }}
                    >
                      Close
                    </button>
                  </div>

                  <h2 style={{ fontSize: "1.1rem", margin: "0.25rem 0 0.2rem" }}>
                    Choose an account
                  </h2>
                  <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                    to continue to Self-Healing Platform
                  </p>

                  {deviceAccounts.length > 0 && (
                    <div className="google-account-list">
                      {deviceAccounts.map((acct) => (
                        <div key={acct.email} className="google-account-item">
                          <button
                            type="button"
                            className="google-account-btn"
                            disabled={busy}
                            onClick={() => signInWithDeviceGoogleAccount(acct.email, acct.full_name)}
                          >
                            <span className="google-avatar">
                              {(acct.full_name || acct.email || "G").slice(0, 1).toUpperCase()}
                            </span>
                            <span style={{ overflow: "hidden" }}>
                              <div style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                                {acct.full_name || acct.email.split("@")[0]}
                              </div>
                              <div className="muted" style={{ fontSize: "0.78rem" }}>
                                {acct.email}
                              </div>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Remove ${acct.email}`}
                            onClick={() => {
                              const next = removeDeviceGoogleAccount(acct.email);
                              setDeviceAccounts(next);
                              if (next.length === 0) setShowAddGoogleForm(true);
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {deviceAccounts.length > 0 && !showAddGoogleForm && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ width: "100%", marginTop: "0.25rem" }}
                      onClick={() => setShowAddGoogleForm(true)}
                    >
                      + Use another Google account on this device
                    </button>
                  )}

                  {showAddGoogleForm && (
                    <form
                      onSubmit={handleDevGoogleSubmit}
                      style={{
                        marginTop: "0.85rem",
                        paddingTop: "0.75rem",
                        borderTop: "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.65rem",
                      }}
                    >
                      <div>
                        <label htmlFor="googleEmail">Google Email</label>
                        <input
                          id="googleEmail"
                          type="email"
                          required
                          placeholder="you@gmail.com"
                          value={googleEmail}
                          onChange={(e) => setGoogleEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <label htmlFor="googleName">Display Name (optional)</label>
                        <input
                          id="googleName"
                          type="text"
                          placeholder="Your Name"
                          value={googleName}
                          onChange={(e) => setGoogleName(e.target.value)}
                        />
                      </div>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        {busy ? "Signing in..." : "Continue with Google Account"}
                      </button>
                    </form>
                  )}

                  {error && (
                    <div style={{ color: "var(--text-primary)", fontSize: "0.82rem", fontWeight: 600, marginTop: "0.65rem" }}>
                      {error}
                    </div>
                  )}

                  <p className="muted" style={{ marginTop: "0.85rem", marginBottom: 0, fontSize: "0.72rem", lineHeight: 1.4 }}>
                    Browser security prevents reading Chrome/Windows Google accounts without an OAuth Client ID. Accounts used here are remembered on this device; set <code>GOOGLE_CLIENT_ID</code> in <code>.env</code> to show live Chrome accounts from <code>accounts.google.com</code>.
                  </p>
                </div>
              </div>
            )}
          </>
        )}
      </div>
  );

  if (embedded) return cardContent;

  return <div className="login-shell">{cardContent}</div>;
}
