import { useState } from "react";
import { api } from "../api/client";
import StatusBadge from "./StatusBadge";
import "./Contact2.css";

function InfoIcon({ kind }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };
  switch (kind) {
    case "mail":
      return (
        <svg {...common}>
          <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
          <polyline points="22,6 12,13 2,6" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
          <circle cx="12" cy="10" r="3" />
        </svg>
      );
    case "clock":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      );
  }
}

export default function Contact2({ addToast }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState(
    () => localStorage.getItem("healx_workspace_email") || ""
  );
  const [topic, setTopic] = useState("Enterprise Self-Healing");
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const saved = await api.submitContact({
        name: name.trim(),
        email: email.trim(),
        topic,
        message: message.trim(),
      });
      const record = {
        id: saved?.ticket_code || `HX-${Date.now().toString().slice(-6)}`,
        name: saved?.name || name.trim(),
        email: saved?.email || email.trim(),
        topic: saved?.topic || topic,
        message: saved?.message || message.trim(),
        submittedAt: saved?.created_at || new Date().toISOString(),
      };
      setSubmitted(record);
      addToast?.("Inquiry Sent", `HEALX AI ticket ${record.id} logged for ${record.email}`, "success");
      setMessage("");
    } catch (err) {
      setError(err.message || "Unable to submit inquiry.");
      addToast?.("Submission Error", err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="contact2" aria-label="Contact HEALX AI company information and support form">
      <div className="contact2__info">
        <div>
          <span className="badge">COMPANY INFORMATION</span>
          <h2 style={{ margin: "0.75rem 0 0.4rem", fontSize: "1.45rem" }}>
            Connect with HEALX AI
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: "0.9rem" }}>
            Questions about 24/7 autonomous recovery, custom Docker/Nginx clusters, or Enterprise SLAs? Reach our engineering desk directly.
          </p>
        </div>

        <div className="contact2__info-list">
          <div className="contact2__info-item">
            <span className="contact2__icon">
              <InfoIcon kind="mail" />
            </span>
            <div>
              <div className="contact2__info-label">Engineering &amp; Support Email</div>
              <div className="contact2__info-value">pratikkisave@gmail.com</div>
            </div>
          </div>

          <div className="contact2__info-item">
            <span className="contact2__icon">
              <InfoIcon kind="pin" />
            </span>
            <div>
              <div className="contact2__info-label">Headquarters</div>
              <div className="contact2__info-value">HEALX AI Reliability Lab • Pune, India</div>
            </div>
          </div>

          <div className="contact2__info-item">
            <span className="contact2__icon">
              <InfoIcon kind="clock" />
            </span>
            <div>
              <div className="contact2__info-label">SRE Escalation Window</div>
              <div className="contact2__info-value">24/7 Automated • &lt; 15 min Enterprise Response</div>
            </div>
          </div>

          <div className="contact2__info-item">
            <span className="contact2__icon">
              <InfoIcon kind="link" />
            </span>
            <div>
              <div className="contact2__info-label">Platform Repository</div>
              <div className="contact2__info-value">
                <a
                  href="https://github.com/pratikkisave/webheal"
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: "underline" }}
                >
                  github.com/pratikkisave/webheal
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="contact2__form-wrap">
        {submitted ? (
          <div className="contact2__receipt" role="status">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
              <strong>Message Received • {submitted.id}</strong>
              <StatusBadge value="RESOLVED" />
            </div>
            <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
              Thank you, <strong>{submitted.name}</strong>. Our reliability team received your inquiry under{" "}
              <strong>{submitted.topic}</strong> and will reply to <strong>{submitted.email}</strong>.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSubmitted(null)}
              >
                Send Another Message
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
            <div className="contact2__row">
              <div>
                <label htmlFor="contactName">Your Name</label>
                <input
                  id="contactName"
                  required
                  placeholder="Pratik Kisave"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="contactEmail">Work Email</label>
                <input
                  id="contactEmail"
                  type="email"
                  required
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label htmlFor="contactTopic">Topic</label>
              <select
                id="contactTopic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              >
                <option value="Enterprise Self-Healing">Enterprise Self-Healing</option>
                <option value="24/7 Website Monitoring">24/7 Website Monitoring</option>
                <option value="Incident Escalation & AI Copilot">Incident Escalation &amp; AI Copilot</option>
                <option value="Billing & Plans">Billing &amp; Plans</option>
                <option value="Technical Support">Technical Support</option>
              </select>
            </div>

            <div>
              <label htmlFor="contactMessage">Message</label>
              <textarea
                id="contactMessage"
                className="contact2__textarea"
                required
                placeholder="Tell us about your web application architecture, traffic volume, or SLA goals..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <span className="muted" style={{ fontSize: "0.78rem" }}>
                {error || "Direct routing to HEALX AI SRE engineering desk"}
              </span>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Sending..." : "Send Message →"}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
