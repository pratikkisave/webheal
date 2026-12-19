import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../hooks/useAuth";

const QUICK_PROMPTS = [
  "Show exact error & how to fix",
  "Why is database failing?",
  "Fix persistent memory leak",
  "Fix app crash loop",
];

export default function AdvisorChatbot({ externalRequest, onClearExternal }) {
  const { isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiProvider, setAiProvider] = useState("local");
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Hi! I check your exact app errors and explain how to fix strong issues that were not solved automatically. Click 'Show exact error & how to fix' or type your question below.",
      exactError: null,
      poweredBy: null,
    },
  ]);

  function syncProvider(data) {
    if (!data) return;
    if (data.ai_provider) {
      setAiProvider(data.ai_provider);
    } else if (data.openai_configured) {
      setAiProvider("openai");
    } else if (data.gemini_configured) {
      setAiProvider("gemini");
    } else {
      setAiProvider("local");
    }
  }

  useEffect(() => {
    if (!open) return;
    api
      .getAdvisorStatus()
      .then((s) => syncProvider(s))
      .catch(() => {});
  }, [open]);

  async function sendMessage(text, incidentId = null, appId = null) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, { role: "user", text: trimmed }]);
    setBusy(true);
    try {
      const res = await api.askAdvisor({
        message: trimmed,
        incident_id: incidentId,
        app_id: appId,
      });
      syncProvider(res);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.reply,
          exactError: res.exact_error || null,
          poweredBy: res.powered_by || null,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Unable to fetch advice: ${err.message}` },
      ]);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!externalRequest) return;
    setOpen(true);
    sendMessage(
      externalRequest.message,
      externalRequest.incidentId || null,
      externalRequest.appId || null
    );
    onClearExternal?.();
  }, [externalRequest]);

  function handleSubmit(e) {
    e.preventDefault();
    const msg = input;
    setInput("");
    sendMessage(msg);
  }

  async function handleSaveKey(e) {
    e.preventDefault();
    try {
      const res = await api.updateAiSettings(apiKeyInput);
      syncProvider(res);
      setApiKeyInput("");
      setShowKeyForm(false);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.openai_configured
            ? `OpenAI (${res.openai_model}) is now connected!`
            : res.gemini_configured
            ? `Gemini AI (${res.gemini_model}) is now connected!`
            : "AI key cleared; using built-in advisor.",
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Failed to save AI key: ${err.message}` },
      ]);
    }
  }

  const aiReady = aiProvider !== "local";
  const badgeText = aiProvider === "openai" ? "OPENAI" : aiProvider === "gemini" ? "GEMINI" : "LOCAL";

  return (
    <>
      {open && (
        <section className="card advisor-panel" aria-label="AI Troubleshooting Advisor">
          <div className="advisor-header">
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
              <span className="brand-dot is-live" />
              <strong style={{ fontSize: "0.88rem" }}>AI Error Advisor</strong>
              <span className="badge" style={{ fontSize: "0.66rem" }}>
                {badgeText}
              </span>
            </div>
            <div style={{ display: "flex", gap: "0.35rem" }}>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowKeyForm((v) => !v)}
                >
                  {aiReady ? "Key ✓" : "Set AI Key"}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </div>

          {showKeyForm && isAdmin && (
            <form
              onSubmit={handleSaveKey}
              style={{
                padding: "0.65rem 1rem",
                borderBottom: "1px solid var(--border)",
                display: "flex",
                gap: "0.45rem",
              }}
            >
              <input
                type="password"
                aria-label="AI API Key"
                placeholder="Paste OPENAI or GEMINI API key..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Save
              </button>
            </form>
          )}

          <div className="advisor-messages">
            {messages.map((m, idx) => (
              <div key={idx} className={`advisor-msg ${m.role}`}>
                {m.exactError && (
                  <div className="exact-error-box">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "0.4rem", marginBottom: "0.25rem" }}>
                      <strong>EXACT ERROR • {m.exactError.app_name}</strong>
                      <span>HTTP {m.exactError.http_status_code || "DOWN"}</span>
                    </div>
                    <div>{m.exactError.error_summary}</div>
                    {m.exactError.failed_recovery_attempts?.length > 0 && (
                      <div className="muted" style={{ fontSize: "0.73rem", marginTop: "0.25rem" }}>
                        Agent tried: {m.exactError.failed_recovery_attempts.join(" | ")}
                      </div>
                    )}
                    {m.exactError.log_lines?.length > 0 && (
                      <pre className="exact-error-logs">
                        {m.exactError.log_lines.join("\n")}
                      </pre>
                    )}
                  </div>
                )}
                <div>{m.text}</div>
              </div>
            ))}
          </div>

          <div className="advisor-chips">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="btn btn-sm"
                style={{ fontSize: "0.72rem", padding: "0.22rem 0.5rem" }}
                disabled={busy}
                onClick={() => sendMessage(q)}
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="advisor-input-row">
            <input
              aria-label="Ask AI Advisor"
              placeholder="Ask in plain words or click a prompt above..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "..." : "Send"}
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className="btn btn-primary advisor-fab"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "Hide AI Advisor" : "AI Error Advisor"}
      </button>
    </>
  );
}
