import { useState } from "react";
import AnimatedContent from "./AnimatedContent";
import "./Hero14.css";

export default function Hero14({
  badge = "HEALX AI • AUTONOMOUS INFRASTRUCTURE",
  headline = "Self-healing intelligence for modern web apps.",
  subtitle = "Detect failures, diagnose root cause with AI, and recover downtime automatically—zero setup or login required.",
  placeholder = "Enter a website URL or work email to begin...",
  ctaLabel = "Enter Platform",
  footnote = "99.98% Availability SLA  •  1.8s Average Recovery  •  Instant Access",
  onSubmitCapture,
}) {
  const [value, setValue] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    onSubmitCapture?.(value.trim());
  }

  return (
    <section className="genai-welcome" aria-label="HEALX AI landing hero">
      <div className="genai-aura" aria-hidden="true" />

      <AnimatedContent
        className="genai-inner"
        distance={32}
        duration={0.7}
        stagger={0.07}
        trigger="mount"
      >
        <div className="hero14__eyebrow">
          <span className="brand-dot is-live" />
          <span>{badge}</span>
        </div>

        <h1 className="hero14__headline">{headline}</h1>

        <p className="hero14__subtitle">{subtitle}</p>

        <form className="hero14__capture" onSubmit={handleSubmit}>
          <input
            type="text"
            className="hero14__input"
            aria-label="Work email or workspace handle"
            placeholder={placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="submit" className="btn btn-primary hero14__cta">
            {ctaLabel} →
          </button>
        </form>

        <div className="genai-footnote">{footnote}</div>
      </AnimatedContent>
    </section>
  );
}
