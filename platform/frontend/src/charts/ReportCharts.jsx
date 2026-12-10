import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Title,
  Tooltip,
} from "chart.js";
import { Bar, Doughnut } from "react-chartjs-2";
import { useTheme } from "../hooks/useTheme";

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
);

export function RecoveryComparisonChart({ comparison }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";
  const tickColor = isDark ? "#a1a1aa" : "#52525b";
  const gridColor = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(9, 9, 11, 0.08)";

  const autoVal = comparison?.automatic_avg_mttr_seconds ?? 0;
  const manualVal = comparison?.manual_avg_mttr_seconds ?? 300;

  const data = {
    labels: ["Automatic Self-Healing MTTR", "Manual Intervention MTTR"],
    datasets: [
      {
        label: "Mean Time To Recover (seconds)",
        data: [autoVal, manualVal],
        backgroundColor: isDark ? ["#fafafa", "#52525b"] : ["#09090b", "#a1a1aa"],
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
  const tickColor = isDark ? "#a1a1aa" : "#52525b";
  const gridColor = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(9, 9, 11, 0.08)";

  const data = {
    labels: actionStats.map((a) => a.action_name),
    datasets: [
      {
        label: "Verified Success Rate %",
        data: actionStats.map((a) => a.success_rate_percent),
        backgroundColor: isDark ? "#e4e4e7" : "#18181b",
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
  const tickColor = isDark ? "#a1a1aa" : "#52525b";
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
        backgroundColor: isDark
          ? ["#fafafa", "#d4d4d8", "#a1a1aa", "#71717a", "#52525b", "#3f3f46"]
          : ["#09090b", "#27272a", "#52525b", "#71717a", "#a1a1aa", "#d4d4d8"],
        borderColor: isDark ? "#121216" : "#ffffff",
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
