import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import Hero14 from "../components/Hero14";

export default function LandingHeroPage({ addToast }) {
  const navigate = useNavigate();
  const [enterOpen, setEnterOpen] = useState(false);
  const [capturedEmail, setCapturedEmail] = useState("");

  useEffect(() => {
    if (!enterOpen) return undefined;
    function onKey(e) {
      if (e.key === "Escape") setEnterOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enterOpen]);

  function openEnterPopup(val = "") {
    if (val) {
      setCapturedEmail(val);
      localStorage.setItem("healx_workspace_email", val);
      addToast?.("Workspace Ready", `Prepared HEALX AI session for ${val}`, "success");
    }
    setEnterOpen(true);
  }

  function enterAt(path) {
    setEnterOpen(false);
    navigate(path);
  }

  return (
    <div style={{ minHeight: "calc(100vh - 110px)", display: "flex", alignItems: "center" }}>
      <Hero14
        onSubmitCapture={(val) => openEnterPopup(val)}
        onQuickEnter={(val) => openEnterPopup(val)}
      />

      {enterOpen &&
        createPortal(
          <div
            className="hero14-pop-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Enter HEALX AI Workspace"
            onClick={() => setEnterOpen(false)}
          >
            <div className="hero14-pop-modal" onClick={(e) => e.stopPropagation()}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  marginBottom: "0.55rem",
                }}
              >
                <span className="badge badge-up">HEALX AI READY</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setEnterOpen(false)}
                >
                  Close
                </button>
              </div>

              <h2 style={{ margin: "0.25rem 0 0.4rem", fontSize: "1.45rem" }}>
                Enter HEALX AI Platform
              </h2>
              <p className="muted" style={{ marginTop: 0, marginBottom: "1.15rem" }}>
                {capturedEmail
                  ? `Workspace initialized for ${capturedEmail}. Launch any self-healing capability below without authentication.`
                  : "Launch straight into the autonomous monitoring workspace—zero sign-in required."}
              </p>

              <div style={{ display: "grid", gap: "0.65rem" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ justifyContent: "space-between", padding: "0.85rem 1rem" }}
                  onClick={() => enterAt("/check")}
                >
                  <span>Start Website Health Inspection</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: "space-between", padding: "0.85rem 1rem" }}
                  onClick={() => enterAt("/overview")}
                >
                  <span>View Live Telemetry Stream</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: "space-between", padding: "0.85rem 1rem" }}
                  onClick={() => enterAt("/monitor")}
                >
                  <span>Launch Continuous 24/7 Watcher</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: "space-between", padding: "0.85rem 1rem" }}
                  onClick={() => enterAt("/upgrade")}
                >
                  <span>Explore Plans &amp; Payment</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: "space-between", padding: "0.85rem 1rem" }}
                  onClick={() => enterAt("/about")}
                >
                  <span>About Us &amp; Engineering Contact</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
