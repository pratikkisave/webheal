import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import Auth2AdminPanel from "./Auth2AdminPanel";
import CommandPalette from "./CommandPalette";
import Navigation2 from "./Navigation2";

const USER_NAV_GROUPS = [
  {
    group: "Monitoring",
    items: [
      {
        to: "/check",
        label: "Check Web App",
        shortLabel: "Check",
        icon: "probe",
        desc: "Instant live URL health probe & 0–100 diagnostic scoring.",
      },
      {
        to: "/overview",
        label: "Live Overview",
        shortLabel: "Overview",
        icon: "overview",
        desc: "Real-time availability, CPU, latency & telemetry charts.",
      },
      {
        to: "/monitor",
        label: "24/7 Monitor",
        shortLabel: "Monitor",
        icon: "probe",
        desc: "Continuous watchers, recovery webhooks & status badges.",
      },
    ],
  },
  {
    group: "Workspace",
    items: [
      {
        to: "/user-reports",
        label: "SLA & Alerts",
        shortLabel: "Alerts",
        icon: "reports",
        desc: "Uptime SLA metrics and personal Email/Slack/Telegram channels.",
      },
      {
        to: "/upgrade",
        label: "Buy Premium",
        shortLabel: "Plans",
        icon: "plan",
        desc: "Interactive plan tiers, billing receipts & instant upgrades.",
      },
      {
        to: "/settings",
        label: "Settings",
        shortLabel: "Settings",
        icon: "settings",
        desc: "Profile identity, alerts, theme & About Us / company desk.",
      },
    ],
  },
];

const ADMIN_NAV_GROUPS = [
  {
    group: "Control Plane",
    items: [
      {
        to: "/",
        label: "Admin Overview",
        shortLabel: "Overview",
        icon: "overview",
        end: true,
        desc: "Global availability SLA, MTTD/MTTR KPIs & live event feed.",
      },
      {
        to: "/applications",
        label: "Applications",
        shortLabel: "Apps",
        icon: "overview",
        desc: "Register services and trigger Docker/DB recovery controls.",
      },
      {
        to: "/incidents",
        label: "Incidents",
        shortLabel: "Incidents",
        icon: "incidents",
        desc: "Fault lifecycle timeline, root-cause evidence & AI triage.",
      },
      {
        to: "/recovery",
        label: "Recovery History",
        shortLabel: "Recovery",
        icon: "history",
        desc: "Action verification outcomes and effectiveness benchmarks.",
      },
    ],
  },
  {
    group: "Governance",
    items: [
      {
        to: "/rules",
        label: "Rules & Policies",
        icon: "rules",
        desc: "Threshold rules and automated fault-to-action policies.",
      },
      {
        to: "/agent",
        label: "Autonomous Agent",
        icon: "plan",
        desc: "Error-budget forecasting, shadow toggle & AI postmortems.",
      },
      {
        to: "/reports",
        label: "Reports",
        icon: "reports",
        desc: "Manual vs automatic MTTR comparisons and breakdowns.",
      },
      {
        to: "/alerts",
        label: "Alerts & Logs",
        icon: "incidents",
        desc: "SMTP, Slack, and Telegram alert rules and delivery logs.",
      },
    ],
  },
  {
    group: "Users & Audits",
    items: [
      {
        to: "/users",
        label: "Users & Plans",
        icon: "users",
        desc: "Subscriber tier distribution, MRR & plan upgrade history.",
      },
      {
        to: "/checks",
        label: "User URL Checks",
        icon: "probe",
        desc: "Audit log of all user-submitted URL health inspections.",
      },
    ],
  },
];

export default function Layout({ wsConnected, onRefreshTick, onOpenAdvisor, onOpenAuth, addToast }) {
  const { user, isAdmin, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cornerLoginOpen, setCornerLoginOpen] = useState(false);

  const navGroups = isAdmin ? ADMIN_NAV_GROUPS : USER_NAV_GROUPS;
  const navItems = navGroups.flatMap((g) => g.items);
  const hideModuleNav = !isAdmin && location.pathname === "/";

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCornerLoginOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function handleCornerTrigger() {
    if (onOpenAuth) {
      onOpenAuth();
      return;
    }
    setCornerLoginOpen((v) => !v);
  }

  return (
    <div className="app-shell">
      <Navigation2
        wsConnected={wsConnected}
        isAdmin={isAdmin}
        user={user}
        hideModuleNav={hideModuleNav}
        navGroups={navGroups}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenCommand={() => setCmdOpen(true)}
        onRefreshTick={isAdmin ? onRefreshTick : undefined}
        onOpenAdminLogin={handleCornerTrigger}
        onLogout={logout}
        cornerLoginOpen={cornerLoginOpen}
      />

      {cornerLoginOpen &&
        !isAdmin &&
        createPortal(
          <div
            className="auth2-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Admin Corner Login"
            onClick={() => setCornerLoginOpen(false)}
          >
            <Auth2AdminPanel
              addToast={addToast}
              onClose={() => setCornerLoginOpen(false)}
              onSuccess={() => setCornerLoginOpen(false)}
            />
          </div>,
          document.body
        )}

      <div className="main-area">
        <main className="page-content" style={{ maxWidth: "1360px", width: "100%", margin: "0 auto" }}>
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
        onRunCycle={isAdmin ? onRefreshTick : undefined}
        onToggleTheme={toggleTheme}
        onOpenAdvisor={onOpenAdvisor}
        onLogout={isAdmin ? logout : undefined}
      />
    </div>
  );
}
