import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import CommandPalette from "./CommandPalette";
import StatusBadge from "./StatusBadge";

function NavIcon({ kind }) {
  const common = {
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };
  switch (kind) {
    case "overview":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7" height="7" />
          <rect x="14" y="3" width="7" height="7" />
          <rect x="14" y="14" width="7" height="7" />
          <rect x="3" y="14" width="7" height="7" />
        </svg>
      );
    case "users":
      return (
        <svg {...common}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "probe":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M8 12h2l2-4 2 8 2-4h2" />
        </svg>
      );
    case "incidents":
      return (
        <svg {...common}>
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      );
    case "reports":
      return (
        <svg {...common}>
          <line x1="18" y1="20" x2="18" y2="10" />
          <line x1="12" y1="20" x2="12" y2="4" />
          <line x1="6" y1="20" x2="6" y2="14" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.42 1.1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
  }
}

const ADMIN_NAV_ITEMS = [
  { to: "/", label: "Overview", icon: "overview", end: true },
  { to: "/users", label: "Users & Plans", icon: "users" },
  { to: "/checks", label: "User URL Checks", icon: "probe" },
  { to: "/incidents", label: "Incidents", icon: "incidents" },
];

export default function Layout({ wsConnected, onRefreshTick, onOpenAdvisor, onOpenAuth }) {
  const { user, isAdmin, plan, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString([], { hour12: false }));

  const isPaidUser = plan === "pro" || plan === "enterprise";
  const guestNavItems = [
    { to: "/", label: "Check Web App", icon: "probe", end: true },
    { to: "/overview", label: "Live Overview", icon: "overview" },
    { to: "/upgrade", label: "Buy Premium", icon: "plan" },
  ];
  const userNavItems = isPaidUser
    ? [
        { to: "/", label: "Check Web App", icon: "probe", end: true },
        { to: "/monitor", label: "24/7 Monitor", icon: "overview" },
        { to: "/user-reports", label: "Reports & Alerts", icon: "reports" },
        { to: "/upgrade", label: "Plan & Billing", icon: "plan" },
        { to: "/settings", label: "Settings", icon: "settings" },
      ]
    : [
        { to: "/", label: "Check Web App", icon: "probe", end: true },
        { to: "/upgrade", label: "Buy Premium", icon: "plan" },
        { to: "/settings", label: "Settings", icon: "settings" },
      ];
  const navItems = !user ? guestNavItems : isAdmin ? ADMIN_NAV_ITEMS : userNavItems;

  useEffect(() => {
    const id = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour12: false }));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span
            className={`brand-dot${wsConnected ? " is-live" : ""}`}
            style={{ opacity: wsConnected ? 1 : 0.35 }}
            title={wsConnected ? "Live WebSocket connected" : "Reconnecting WebSocket"}
          />
          <div>
            <div>HEALX AI</div>
            <div className="muted" style={{ fontSize: "0.68rem", fontWeight: 500, letterSpacing: "0.05em" }}>
              {isAdmin ? "ENTERPRISE SRE CONTROL" : "AUTONOMOUS SELF-HEALING"}
            </div>
          </div>
        </div>

        <nav className="nav-list">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              <NavIcon kind={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        {user && (
          <div className="card" style={{ padding: "0.85rem" }}>
            <div style={{ fontSize: "0.82rem", fontWeight: 600 }}>{user?.full_name}</div>
            <div className="muted" style={{ fontSize: "0.74rem", marginBottom: "0.5rem", wordBreak: "break-all" }}>
              {user?.email}
            </div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
              <StatusBadge value={isAdmin ? user?.role : `PLAN: ${plan}`} />
            </div>
          </div>
        )}
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-meta">
            <span className="stream-pill">
              <span
                className={`brand-dot${wsConnected ? " is-live" : ""}`}
                style={{ width: "7px", height: "7px", opacity: wsConnected ? 1 : 0.4 }}
              />
              <span>
                {!user
                  ? wsConnected
                    ? "HEALX AI LIVE"
                    : "HEALX AI"
                  : isAdmin
                  ? wsConnected
                    ? "MAPE-K LIVE"
                    : "POLLING"
                  : "USER PORTAL"}
              </span>
            </span>
            <span className="kbd-hint" title="Local telemetry clock">
              {clock}
            </span>
          </div>

          <div className="topbar-meta">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCmdOpen(true)}
              title="Open Quick Command Palette (Ctrl+K)"
            >
              <span>Quick Command</span>
              <span className="kbd-hint">Ctrl+K</span>
            </button>
            {isAdmin && onRefreshTick && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onRefreshTick}>
                Run MAPE-K Cycle
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={toggleTheme}>
              {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
            {user ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={logout}>
                Logout
              </button>
            ) : (
              onOpenAuth && (
                <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
                  Sign In / Admin
                </button>
              )
            )}
          </div>
        </header>

        <main className="page-content">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        navItems={navItems}
        isAdmin={isAdmin}
        onRunCycle={onRefreshTick}
        onToggleTheme={toggleTheme}
        onOpenAdvisor={onOpenAdvisor}
        onLogout={logout}
      />
    </div>
  );
}
