import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

export default function CommandPalette({
  open,
  onClose,
  navItems,
  isAdmin,
  onRunCycle,
  onToggleTheme,
  onOpenAdvisor,
  onLogout,
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const commands = useMemo(() => {
    const navCmds = (navItems || []).map((item) => ({
      id: `nav-${item.to}`,
      group: "Navigation",
      label: `Go to ${item.label}`,
      hint: item.to,
      action: () => navigate(item.to),
    }));

    const actionCmds = [
      ...(isAdmin && onRunCycle
        ? [
            {
              id: "act-cycle",
              group: "Operations",
              label: "Run MAPE-K Autonomous Cycle Now",
              hint: "Orchestrator",
              action: () => onRunCycle(),
            },
          ]
        : []),
      ...(onOpenAdvisor
        ? [
            {
              id: "act-advisor",
              group: "Diagnostics",
              label: "Open AI Error Advisor",
              hint: "Gemini SRE",
              action: () => onOpenAdvisor(),
            },
          ]
        : []),
      {
        id: "act-theme",
        group: "Preferences",
        label: "Toggle Dark / Light Workspace Theme",
        hint: "Theme",
        action: () => onToggleTheme?.(),
      },
      {
        id: "act-logout",
        group: "Session",
        label: "Sign Out of Current Session",
        hint: "Auth",
        action: () => onLogout?.(),
      },
    ];
    return [...navCmds, ...actionCmds];
  }, [navItems, isAdmin, onRunCycle, onToggleTheme, onOpenAdvisor, onLogout, navigate]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        c.hint.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  function runSelected(cmd) {
    if (!cmd) return;
    cmd.action();
    onClose();
  }

  function handleKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runSelected(filtered[activeIndex]);
    }
  }

  return (
    <div
      className="command-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div className="card command-modal" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="command-search-row">
          <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 700 }}>
            ⌘
          </span>
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, run MAPE-K cycle, toggle theme..."
            aria-label="Search commands"
            style={{ border: "none", background: "transparent", boxShadow: "none", padding: "0.25rem 0" }}
          />
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="command-list">
          {filtered.length === 0 ? (
            <div className="muted" style={{ padding: "1rem", textAlign: "center", fontSize: "0.85rem" }}>
              No matching commands found.
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                className={`command-item${idx === activeIndex ? " active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => runSelected(cmd)}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>{cmd.label}</div>
                  <div className="muted" style={{ fontSize: "0.73rem" }}>{cmd.group}</div>
                </div>
                <span className="kbd-hint">{cmd.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
