export default function StatusBadge({ value }) {
  const norm = String(value || "UNKNOWN").toLowerCase();
  const isPulsing = ["up", "open", "recovering", "escalated", "detect", "verify"].includes(norm);
  return (
    <span className={`badge badge-${norm}`}>
      <span className={`status-dot status-dot-${norm}${isPulsing ? " is-pulsing" : ""}`} aria-hidden="true" />
      <span>{value || "UNKNOWN"}</span>
    </span>
  );
}
