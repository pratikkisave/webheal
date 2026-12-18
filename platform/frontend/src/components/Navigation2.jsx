import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import StatusBadge from "./StatusBadge";
import "./Navigation2.css";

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
    case "rules":
      return (
        <svg {...common}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <polyline points="1 4 1 10 7 10" />
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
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

export default function Navigation2({
  wsConnected,
  isAdmin,
  user,
  hideModuleNav = false,
  navGroups = [],
  theme,
  onToggleTheme,
  onOpenCommand,
  onRefreshTick,
  onOpenAdminLogin,
  onLogout,
  cornerLoginOpen,
}) {
  const location = useLocation();
  const [openMenu, setOpenMenu] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 860px)").matches
      : false
  );
  const navRef = useRef(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(max-width: 860px)");
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    if (mq.addEventListener) {
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    mq.addListener?.(sync);
    return () => mq.removeListener?.(sync);
  }, []);

  const allNavItems = navGroups.flatMap((g) => g.items);
  const androidDockItems =
    allNavItems.length > 5
      ? [
          allNavItems[0],
          allNavItems[1],
          allNavItems[2],
          allNavItems[allNavItems.length - 2],
          allNavItems[allNavItems.length - 1],
        ]
      : allNavItems;

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, [location.pathname, isAdmin]);

  useEffect(() => {
    function onDocClick(e) {
      if (navRef.current && !navRef.current.contains(e.target)) {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    }
    function onKey(e) {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <>
    <header className="nav2-wrap" ref={navRef}>
      <div className="nav2-bar">
        <div className="nav2-left">
          <NavLink to="/" className="nav2-brand-link" title="HEALX AI Home">
            <span
              className={`brand-dot${wsConnected ? " is-live" : ""}`}
              style={{ opacity: wsConnected ? 1 : 0.4 }}
            />
            <span>HEALX AI</span>
          </NavLink>
          {!hideModuleNav && (
            <span className="nav2-mode-pill">
              {isAdmin ? "ADMIN PANEL" : "USER PANEL"}
            </span>
          )}
        </div>

        {!hideModuleNav && (
          <nav
            className="nav2-center"
            aria-label={isAdmin ? "Admin navigation" : "User navigation"}
          >
            {navGroups.map((group) => {
              const isOpen = openMenu === group.group;
              const isCurrent = group.items.some((item) =>
                item.end
                  ? location.pathname === item.to
                  : location.pathname.startsWith(item.to)
              );
              return (
                <div
                  key={group.group}
                  className="nav2-menu-item"
                  onMouseEnter={() => setOpenMenu(group.group)}
                  onMouseLeave={() => setOpenMenu(null)}
                >
                  <button
                    type="button"
                    className={`nav2-trigger${isOpen ? " is-open" : ""}${isCurrent ? " is-current" : ""}`}
                    aria-expanded={isOpen}
                    aria-haspopup="menu"
                    onClick={() => setOpenMenu(isOpen ? null : group.group)}
                  >
                    <span>{group.group}</span>
                    <svg
                      className="nav2-chevron"
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {isOpen && (
                    <div className="nav2-dropdown" role="menu" aria-label={group.group}>
                      <div className="nav2-dropdown-grid">
                        {group.items.map((item) => (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            end={item.end}
                            role="menuitem"
                            className={({ isActive }) =>
                              `nav2-dropdown-card${isActive ? " active" : ""}`
                            }
                            onClick={() => setOpenMenu(null)}
                          >
                            <span className="nav2-card-icon">
                              <NavIcon kind={item.icon} />
                            </span>
                            <div>
                              <div className="nav2-card-title">{item.label}</div>
                              <div className="nav2-card-desc">{item.desc}</div>
                            </div>
                          </NavLink>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        )}

        <div className="nav2-right">
          <div className="nav2-desktop-actions">
            {!hideModuleNav && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onOpenCommand}
                title="Open Quick Command Palette (Ctrl+K)"
              >
                <span>Quick Command</span>
                <span className="kbd-hint">Ctrl+K</span>
              </button>
            )}
            {isAdmin && onRefreshTick && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onRefreshTick}>
                Run MAPE-K Cycle
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onToggleTheme}>
              {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
          </div>

          <div className="corner-auth-wrap" data-testid="corner-login-widget">
            {isAdmin && user ? (
              <>
                <div className="corner-auth-pill" title={user.email}>
                  <span style={{ fontWeight: 700 }}>{user.full_name || "Admin"}</span>
                  <StatusBadge value="ADMIN" />
                </div>
                <button type="button" className="btn btn-sm btn-danger" onClick={onLogout}>
                  Logout
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onOpenAdminLogin}
                aria-expanded={cornerLoginOpen}
                aria-haspopup="dialog"
              >
                Admin Login
              </button>
            )}
          </div>

          <button
            type="button"
            className="btn btn-sm nav2-mobile-toggle"
            aria-expanded={mobileOpen}
            aria-label="Toggle mobile navigation"
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? "Close" : "Menu"}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="nav2-mobile-sheet" role="dialog" aria-label="Mobile navigation drawer">
          {!hideModuleNav &&
            navGroups.map((group) => (
              <div key={group.group}>
                <div className="nav2-mobile-group-title">{group.group}</div>
                <div className="nav2-mobile-list">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) =>
                        `nav2-dropdown-card${isActive ? " active" : ""}`
                      }
                      onClick={() => setMobileOpen(false)}
                    >
                      <span className="nav2-card-icon">
                        <NavIcon kind={item.icon} />
                      </span>
                      <div>
                        <div className="nav2-card-title">{item.label}</div>
                        <div className="nav2-card-desc">{item.desc}</div>
                      </div>
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}

          <div className="nav2-mobile-actions">
            {!hideModuleNav && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenCommand?.();
                }}
              >
                Quick Command
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onToggleTheme}>
              {theme === "dark" ? "Light Mode" : "Dark Mode"}
            </button>
            {isAdmin && onRefreshTick && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ gridColumn: "1 / -1" }}
                onClick={() => {
                  setMobileOpen(false);
                  onRefreshTick();
                }}
              >
                Run MAPE-K Cycle
              </button>
            )}
          </div>
        </div>
      )}
    </header>

    {!hideModuleNav && isMobileViewport && androidDockItems.length > 0 && (
      <nav className="nav2-bottom-bar" aria-label="Android bottom navigation">
        {androidDockItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `nav2-bottom-tab${isActive ? " active" : ""}`}
          >
            <NavIcon kind={item.icon} />
            <span>{item.shortLabel || item.label}</span>
          </NavLink>
        ))}
      </nav>
    )}
    </>
  );
}
