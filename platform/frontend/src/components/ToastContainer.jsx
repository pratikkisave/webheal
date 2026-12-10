export default function ToastContainer({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.variant || "info"}`}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem" }}>
            <strong>{t.title}</strong>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              style={{
                background: "transparent",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                padding: 0,
              }}
            >
              ×
            </button>
          </div>
          {t.message && <div className="muted" style={{ marginTop: "0.2rem" }}>{t.message}</div>}
        </div>
      ))}
    </div>
  );
}

