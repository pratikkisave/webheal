import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import TelemetryCharts from "../charts/TelemetryCharts";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import MaskedHeading from "../components/MaskedHeading";
import StatusBadge from "../components/StatusBadge";

const MAPEK_STAGES = [
  {
    id: "monitor",
    label: "1. Monitor",
    role: "HTTP health, latency, CPU, RAM, DB & logs",
  },
  {
    id: "analyze",
    label: "2. Analyze",
    role: "Threshold breach + z-score / IsolationForest",
  },
  {
    id: "plan",
    label: "3. Plan",
    role: "Root-cause diagnosis + preferred recovery policy",
  },
  {
    id: "execute",
    label: "4. Execute",
    role: "Docker restart, Nginx reroute, webhook, cache flush",
  },
  {
    id: "verify",
    label: "5. Verify",
    role: "Health probe confirmation, MTTR log or escalate",
  },
  {
    id: "knowledge",
    label: "6. Knowledge",
    role: "PostgreSQL history & preferred-action ranking",
  },
];

export default function OverviewPage({
  liveTick,
  lastEvent,
  liveEvents = [],
  addToast,
  publicMode = false,
}) {
  const [apps, setApps] = useState([]);
  const [selectedAppId, setSelectedAppId] = useState(null);
  const [metrics, setMetrics] = useState([]);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [activeStage, setActiveStage] = useState("monitor");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sampleLimit, setSampleLimit] = useState(40);
  const [streamPaused, setStreamPaused] = useState(false);

  async function loadOverview() {
    try {
      if (publicMode) {
        const pub = await api.getPublicOverview();
        setApps(pub.apps || []);
        setSummary(pub.summary || null);
        if (!selectedAppId && pub.apps?.[0]?.id) {
          setSelectedAppId(pub.apps[0].id);
        }
        setMetrics(pub.metrics || []);
        setError("");
        return;
      }
      const [appList, report] = await Promise.all([
        api.getApps(),
        api.getReportsSummary(),
      ]);
      setApps(appList);
      setSummary(report);
      const targetId = selectedAppId || appList[0]?.id;
      if (targetId) {
        setSelectedAppId(targetId);
        const series = await api.getAppMetrics(targetId, sampleLimit);
        setMetrics(series);
      }
      setError("");
    } catch (err) {
      setError(err.message);
      addToast?.("Load error", err.message, "error");
    }
  }

  useEffect(() => {
    if (streamPaused && apps.length > 0) return;
    loadOverview();
  }, [liveTick, selectedAppId, sampleLimit]);

  useEffect(() => {
    if (streamPaused || !lastEvent || lastEvent.type !== "metric_sample" || !lastEvent.data) {
      return;
    }
    const sample = lastEvent.data;
    setApps((prev) =>
      prev.map((a) =>
        a.id === sample.app_id
          ? {
              ...a,
              status: sample.status || a.status,
              latest_metric: {
                ...(a.latest_metric || {}),
                response_time_ms: sample.response_time_ms,
                cpu_percent: sample.cpu_percent,
                memory_percent: sample.memory_percent,
                error_rate: sample.error_rate,
                db_connected: sample.db_connected,
              },
            }
          : a
      )
    );
    if (sample.app_id === selectedAppId) {
      setMetrics((prev) => [
        ...prev.slice(-(sampleLimit - 1)),
        {
          timestamp: sample.timestamp || new Date().toISOString(),
          cpu_percent: sample.cpu_percent,
          memory_percent: sample.memory_percent,
          response_time_ms: sample.response_time_ms,
          error_rate: sample.error_rate,
        },
      ]);
    }
  }, [lastEvent, selectedAppId, sampleLimit, streamPaused]);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      if (statusFilter !== "ALL" && String(app.status || "").toUpperCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        String(app.health_url || "").toLowerCase().includes(q)
      );
    });
  }, [apps, search, statusFilter]);

  const activeStageMeta = MAPEK_STAGES.find((s) => s.id === activeStage) || MAPEK_STAGES[0];
  const selectedApp = apps.find((a) => a.id === selectedAppId) || null;

  return (
    <div>
      <section className="healx-hero" aria-label="HEALX AI hero banner">
        <div className="healx-hero-top">
          <span className="badge">HEALX AI • ENTERPRISE SRE COMMAND CENTER</span>
        </div>
        <MaskedHeading
          text="HEALX AI"
          tag="h2"
          mediaType="image"
          src="/healx-mesh.svg"
          fillScale={1.3}
          parallax={34}
          reveal="scale"
          trigger="mount"
          spotlight
          spotlightRadius={180}
          outline
          outlineWidth={1.2}
          align="left"
          textScale={0.12}
          className="healx-hero-title"
        />
      </section>

      <div className="page-header">
        <div>
          <h1>Platform Overview</h1>
          <div className="muted">
            Enterprise service reliability control plane, live telemetry, and autonomous MAPE-K recovery
          </div>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn btn-sm${streamPaused ? " btn-primary" : ""}`}
            onClick={() => setStreamPaused((p) => !p)}
          >
            {streamPaused ? "Resume Stream" : "Pause Stream"}
          </button>
          {apps.length > 0 && (
            <div style={{ minWidth: "210px" }}>
              <select
                value={selectedAppId || ""}
                onChange={(e) => setSelectedAppId(Number(e.target.value))}
                aria-label="Select monitored application"
              >
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.status})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: "var(--text-primary)", marginBottom: "1rem" }}>
          {error}
        </div>
      )}

      <AnimatedContent
        className="grid-cards"
        distance={50}
        duration={0.7}
        stagger={0.08}
        trigger="mount"
      >
        <div className="card">
          <div className="muted">Global Availability</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.availability_percent ?? 100} suffix="%" />
          </div>
          <div className="muted">Across {apps.length} monitored app(s)</div>
        </div>
        <div className="card">
          <div className="muted">Auto-Recovered Rate</div>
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
          <div className="muted">Mean Time To Detect</div>
        </div>
        <div className="card">
          <div className="muted">Average MTTR</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary?.average_mttr_seconds ?? 0} suffix="s" />
          </div>
          <div className="muted">Mean Time To Recover</div>
        </div>
      </AnimatedContent>

      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>Autonomous MAPE-K Control Loop</h3>
          <span className="muted" style={{ fontSize: "0.78rem" }}>
            Click any stage to inspect active self-healing responsibility
          </span>
        </div>
        <div className="pipeline-strip" style={{ marginBottom: "0.7rem" }}>
          {MAPEK_STAGES.map((stage) => (
            <button
              key={stage.id}
              type="button"
              className={`pipeline-step${activeStage === stage.id ? " active" : ""}`}
              onClick={() => setActiveStage(stage.id)}
            >
              <strong style={{ fontSize: "0.82rem" }}>{stage.label}</strong>
              <span className="muted" style={{ fontSize: "0.71rem" }}>
                Active Engine
              </span>
            </button>
          ))}
        </div>
        <div
          style={{
            padding: "0.65rem 0.85rem",
            borderRadius: "8px",
            background: "var(--bg-input)",
            border: "1px solid var(--border)",
            fontSize: "0.84rem",
          }}
        >
          <strong>{activeStageMeta.label}:</strong> {activeStageMeta.role}
        </div>
      </div>

      <div className="filter-bar">
        <div className="chip-group" role="group" aria-label="Service health filter">
          {[
            { id: "ALL", label: `All (${apps.length})` },
            { id: "UP", label: "Healthy Services" },
            { id: "DEGRADED", label: "Degraded" },
            { id: "DOWN", label: "Critical" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip-btn${statusFilter === f.id ? " active" : ""}`}
              onClick={() => setStatusFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", gap: "0.55rem", alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter services or endpoints..."
            aria-label="Filter monitored services"
            style={{ width: "220px" }}
          />
          <div className="chip-group" role="group" aria-label="Telemetry window">
            {[20, 40, 80].map((n) => (
              <button
                key={n}
                type="button"
                className={`chip-btn${sampleLimit === n ? " active" : ""}`}
                onClick={() => setSampleLimit(n)}
              >
                {n} pts
              </button>
            ))}
          </div>
        </div>
      </div>

      {apps.length === 0 ? (
        <div className="card" style={{ marginBottom: "1.25rem" }}>
          <p className="muted" style={{ margin: 0 }}>
            No user web applications monitored yet. Once a user buys a plan and adds a URL in the User Portal, live 24/7 monitoring metrics will appear here.
          </p>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="card" style={{ marginBottom: "1.25rem" }}>
          <p className="muted" style={{ margin: 0 }}>
            No monitored services match the current filter criteria.
          </p>
        </div>
      ) : (
        <div className="grid-cards">
          {filteredApps.map((app) => {
            const cpu = Math.min(100, Math.max(0, Number(app.latest_metric?.cpu_percent ?? 0)));
            const mem = Math.min(100, Math.max(0, Number(app.latest_metric?.memory_percent ?? 0)));
            const isSelected = app.id === selectedAppId;
            return (
              <div
                key={app.id}
                className="card"
                onClick={() => setSelectedAppId(app.id)}
                style={{
                  cursor: "pointer",
                  borderColor: isSelected ? "var(--accent)" : undefined,
                  borderWidth: isSelected ? "1.5px" : undefined,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                  <strong>{app.name}</strong>
                  <StatusBadge value={app.status} />
                </div>
                <div className="muted" style={{ fontSize: "0.78rem", margin: "0.25rem 0 0.75rem", wordBreak: "break-all" }}>
                  {app.health_url}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", marginBottom: "0.75rem" }}>
                  <div className="meter-row">
                    <div className="meter-label">
                      <span className="muted">CPU Load</span>
                      <strong>{cpu.toFixed(1)}%</strong>
                    </div>
                    <div className="meter-track">
                      <div className="meter-fill" style={{ width: `${cpu}%` }} />
                    </div>
                  </div>
                  <div className="meter-row">
                    <div className="meter-label">
                      <span className="muted">Memory</span>
                      <strong>{mem.toFixed(1)}%</strong>
                    </div>
                    <div className="meter-track">
                      <div className="meter-fill" style={{ width: `${mem}%` }} />
                    </div>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.35rem", fontSize: "0.82rem" }}>
                  <div>Uptime: <strong>{app.availability_percent}%</strong></div>
                  <div>Latency: <strong>{app.latest_metric?.response_time_ms ?? 0}ms</strong></div>
                  <div>Error Rate: <strong>{((app.latest_metric?.error_rate ?? 0) * 100).toFixed(1)}%</strong></div>
                  <div>DB: <strong>{app.latest_metric?.db_connected === false ? "DOWN" : "OK"}</strong></div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedApp && (
        <div className="muted" style={{ fontSize: "0.8rem", marginBottom: "0.5rem" }}>
          {`Telemetry stream: ${selectedApp.name} (${metrics.length} samples)`}
        </div>
      )}
      <TelemetryCharts samples={metrics} />

      {liveEvents.length > 0 && (
        <div className="card" style={{ marginTop: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.65rem" }}>
            <h3 style={{ margin: 0 }}>Real-Time WebSocket Stream</h3>
            <span className="muted" style={{ fontSize: "0.76rem" }}>
              Latest {Math.min(liveEvents.length, 8)} live events
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: "0.78rem" }}>
            {liveEvents.slice(0, 8).map((ev) => (
              <div
                key={ev.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  padding: "0.4rem 0.65rem",
                  borderRadius: "6px",
                  background: "var(--bg-input)",
                  border: "1px solid var(--border)",
                  flexWrap: "wrap",
                }}
              >
                <span>
                  <strong>[{String(ev.type || "event").toUpperCase()}]</strong>{" "}
                  {ev.data?.app_name ? `${ev.data.app_name} ` : ""}
                  {ev.data?.response_time_ms !== undefined
                    ? `latency=${ev.data.response_time_ms}ms status=${ev.data.status}`
                    : ev.data?.fault_type
                    ? `${ev.data.fault_type} (${ev.data.action || ev.data.severity || "event"})`
                    : ev.data?.url
                    ? `${ev.data.url} (${ev.data.health_score}/100)`
                    : ev.data?.plan
                    ? `${ev.data.email} -> ${ev.data.plan}`
                    : `cycle #${ev.data?.cycles_completed ?? "-"}`}
                </span>
                <span className="muted">
                  {new Date(ev.receivedAt).toLocaleTimeString([], { hour12: false })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
