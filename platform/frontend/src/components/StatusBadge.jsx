export default function StatusBadge({ value }) {
  const norm = String(value || "UNKNOWN").toLowerCase();
  return <span className={`badge badge-${norm}`}>{value || "UNKNOWN"}</span>;
}

