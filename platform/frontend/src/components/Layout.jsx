import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import StatusBadge from "./StatusBadge";

const ADMIN_NAV_ITEMS = [
  { to: "/", label: "Overview", end: true },
  { to: "/users", label: "Users & Plans" },
  { to: "/checks", label: "User URL Checks" },
  { to: "/incidents", label: "Incidents" },
];

export default function Layout({ wsConnected, onRefreshTick }) {
  const { user, isAdmin, plan, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const isPaidUser = plan === "pro" || plan === "enterprise";
  const userNavItems = isPaidUser
    ? [
        { to: "/", label: "Check Web App", end: true },
        { to: "/monitor", label: "24/7 Monitor" },
        { to: "/user-reports", label: "Reports & Alerts" },
        { to: "/upgrade", label: "Plan & Billing" },
      ]
    : [
        { to: "/", label: "Check Web App", end: true },
        { to: "/upgrade", label: "Buy Premium" },
      ];
  const navItems = isAdmin ? ADMIN_NAV_ITEMS : userNavItems;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span
            className={`brand-dot${wsConnected ? " is-live" : ""}`}
            style={{ opacity: wsConnected ? 1 : 0.35 }}
            title={wsConnected ? "Live WebSocket connected" : "Reconnecting WebSocket"}
          />
          <span>{isAdmin ? "SELF-HEALING OPS" : "WEB HEALTH CHECK"}</span>
        </div>

        <nav className="nav-list">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="card" style={{ padding: "0.85rem" }}>
          <div style={{ fontSize: "0.82rem", fontWeight: 600 }}>{user?.full_name}</div>
          <div className="muted" style={{ fontSize: "0.76rem", marginBottom: "0.5rem" }}>
            {user?.email}
          </div>
          <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
            <StatusBadge value={isAdmin ? user?.role : `PLAN: ${plan}`} />
          </div>
        </div>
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
                {isAdmin
                  ? wsConnected
                    ? "MAPE-K LIVE"
                    : "POLLING"
                  : "USER PORTAL"}
              </span>
            </span>
          </div>

          <div className="topbar-meta">
            {isAdmin && onRefreshTick && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onRefreshTick}>
                Run MAPE-K Cycle
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={toggleTheme}>
              {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={logout}>
              Logout
            </button>
          </div>
        </header>

        <main className="page-content">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
