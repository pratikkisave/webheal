import { Bar, Doughnut } from "react-chartjs-2";
import "../charts/chartSetup";
import { useTheme } from "../hooks/useTheme";

export function RecoveryComparisonChart({ comparison }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";
  const tickColor = "#475569";
  const gridColor = "rgba(99, 102, 241, 0.12)";

  const autoVal = comparison?.automatic_avg_mttr_seconds ?? 0;
  const manualVal = comparison?.manual_avg_mttr_seconds ?? 300;

  const data = {
    labels: ["Automatic Self-Healing MTTR", "Manual Intervention MTTR"],
    datasets: [
      {
        label: "Mean Time To Recover (seconds)",
        data: [autoVal, manualVal],
        backgroundColor: ["#4f46e5", "#94a3b8"],
        borderRadius: 6,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 500, easing: "easeOutQuart" },
    plugins: { legend: { display: false } },
    scales: {
      x: { ticks: { color: tickColor }, grid: { color: gridColor } },
      y: { ticks: { color: tickColor }, grid: { color: gridColor } },
    },
  };

  return (
    <div style={{ height: "250px" }}>
      <Bar data={data} options={options} />
    </div>
  );
}

export function ActionSuccessChart({ actionStats = [] }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";
  const tickColor = "#475569";
  const gridColor = "rgba(99, 102, 241, 0.12)";

  const data = {
    labels: actionStats.map((a) => a.action_name),
    datasets: [
      {
        label: "Verified Success Rate %",
        data: actionStats.map((a) => a.success_rate_percent),
        backgroundColor: "#6366f1",
        borderRadius: 6,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 500, easing: "easeOutQuart" },
    plugins: { legend: { labels: { color: tickColor } } },
    scales: {
      x: { ticks: { color: tickColor }, grid: { color: gridColor } },
      y: { min: 0, max: 100, ticks: { color: tickColor }, grid: { color: gridColor } },
    },
  };

  return (
    <div style={{ height: "250px" }}>
      <Bar data={data} options={options} />
    </div>
  );
}

export function FaultDistributionChart({ distribution = {} }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";
  const tickColor = "#475569";
  const keys = Object.keys(distribution);
  const values = Object.values(distribution);

  if (keys.length === 0) {
    return <p className="muted">No incidents recorded yet.</p>;
  }

  const data = {
    labels: keys,
    datasets: [
      {
        data: values,
        backgroundColor: ["#4f46e5", "#0ea5e9", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899"],
        borderColor: "#ffffff",
        borderWidth: 2,
      },
    ],
  };

  return (
    <div style={{ height: "250px" }}>
      <Doughnut
        data={data}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: tickColor } } },
        }}
      />
    </div>
  );
}
