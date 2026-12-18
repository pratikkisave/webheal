import { useState } from "react";
import AnimatedContent from "./AnimatedContent";
import MaskedHeading from "./MaskedHeading";
import StatusBadge from "./StatusBadge";
import "./Hero14.css";

const LINE_POINTS = "0,68 28,62 56,66 84,48 112,52 140,34 168,38 196,22 224,26 260,14";
const BAR_HEIGHTS = [38, 52, 46, 74, 62, 88, 94];

export default function Hero14({
  badge = "HEALX AI • AUTONOMOUS INFRASTRUCTURE",
  brandText = "HEALX AI",
  headline = "Self-healing reliability for mission-critical web apps.",
  subtitle = "Monitor live endpoints, diagnose faults with AI playbooks, and trigger automated zero-downtime recovery before customers notice.",
  placeholder = "Enter work email or press Enter Platform...",
  ctaLabel = "Enter Platform",
  metrics = [
    { value: "99.98%", label: "Availability SLA" },
    { value: "1.8s", label: "Average MTTR" },
    { value: "4.9/5", label: "SRE Reliability" },
    { value: "24/7", label: "MAPE-K Active" },
  ],
  onSubmitCapture,
  onQuickEnter,
}) {
  const [email, setEmail] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    onSubmitCapture?.(email.trim());
  }

  return (
    <section className="hero14" aria-label="HEALX AI landing hero">
      <AnimatedContent
        className="hero14__left"
        distance={42}
        duration={0.75}
        stagger={0.08}
        trigger="mount"
      >
        <div className="hero14__eyebrow">
          <span className="brand-dot is-live" />
          <span>{badge}</span>
        </div>

        <div>
          <MaskedHeading
            text={brandText}
            tag="div"
            mediaType="image"
            src="/healx-mesh.svg"
            fillScale={1.3}
            parallax={28}
            reveal="scale"
            trigger="mount"
            spotlight
            spotlightRadius={170}
            outline
            outlineWidth={1.1}
            align="left"
            textScale={0.095}
            className="healx-module-hero-title"
          />
          <h1 className="hero14__headline" style={{ marginTop: "0.45rem" }}>
            {headline}
          </h1>
        </div>

        <p className="hero14__subtitle">{subtitle}</p>

        <form className="hero14__capture" onSubmit={handleSubmit}>
          <input
            type="text"
            className="hero14__input"
            aria-label="Work email or workspace handle"
            placeholder={placeholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" className="btn btn-primary hero14__cta">
            {ctaLabel} →
          </button>
        </form>

        <div className="hero14__actions">
          <button type="button" className="btn btn-sm" onClick={() => onQuickEnter?.(email.trim())}>
            Open Workspace Popup
          </button>
          <span className="muted" style={{ fontSize: "0.8rem" }}>
            Instant User access • No signup or authentication required
          </span>
        </div>

        <div className="hero14__metrics">
          {metrics.map((m) => (
            <div key={m.label}>
              <div className="hero14__metric-val">{m.value}</div>
              <div className="hero14__metric-label">{m.label}</div>
            </div>
          ))}
        </div>
      </AnimatedContent>

      <AnimatedContent distance={52} duration={0.85} delay={0.12} trigger="mount">
        <div className="hero14__preview" aria-label="Live telemetry analytics preview">
          <div className="hero14__preview-top">
            <div className="hero14__preview-dots">
              <span />
              <span />
              <span />
              <strong style={{ marginLeft: "0.35rem", fontSize: "0.78rem" }}>
                HEALX TELEMETRY ENGINE
              </strong>
            </div>
            <StatusBadge value="UP" />
          </div>

          <div className="hero14__preview-grid">
            <div className="hero14__stat-tile">
              <div className="muted" style={{ fontSize: "0.7rem" }}>P95 Latency</div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800 }}>18.4ms</div>
            </div>
            <div className="hero14__stat-tile">
              <div className="muted" style={{ fontSize: "0.7rem" }}>Auto-Healed</div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800 }}>100%</div>
            </div>
            <div className="hero14__stat-tile">
              <div className="muted" style={{ fontSize: "0.7rem" }}>Cluster Load</div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800 }}>24.2%</div>
            </div>
          </div>

          <div className="hero14__charts">
            <div className="hero14__chart-box">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.74rem" }}>
                <span className="muted">Health Velocity</span>
                <strong>+18.4%</strong>
              </div>
              <svg viewBox="0 0 260 88" width="100%" height="92" aria-hidden="true">
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={LINE_POINTS}
                />
              </svg>
            </div>

            <div className="hero14__chart-box">
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.74rem" }}>
                <span className="muted">Recovery</span>
                <strong>MTTR 1.8s</strong>
              </div>
              <div className="hero14__bars" aria-hidden="true">
                {BAR_HEIGHTS.map((h, idx) => (
                  <span key={idx} className="hero14__bar" style={{ height: `${h}%` }} />
                ))}
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
              paddingTop: "0.5rem",
              borderTop: "1px solid var(--border)",
              fontSize: "0.78rem",
            }}
          >
            <span className="muted">Autonomous MAPE-K verification ready</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onQuickEnter?.(email.trim())}
            >
              Launch Now →
            </button>
          </div>
        </div>
      </AnimatedContent>
    </section>
  );
}
