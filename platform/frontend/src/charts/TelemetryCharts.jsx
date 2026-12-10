import {
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import { useTheme } from "../hooks/useTheme";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
);

export default function TelemetryCharts({ samples = [] }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";

  const primaryStroke = isDark ? "#fafafa" : "#09090b";
  const secondaryStroke = isDark ? "#71717a" : "#71717a";
  const tickColor = isDark ? "#a1a1aa" : "#52525b";
  const gridColor = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(9, 9, 11, 0.08)";

  const baseOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 450, easing: "easeOutQuart" },
    plugins: {
      legend: { labels: { color: tickColor, boxWidth: 12 } },
    },
    scales: {
      x: { ticks: { color: tickColor, maxTicksLimit: 8 }, grid: { color: gridColor } },
      y: { ticks: { color: tickColor }, grid: { color: gridColor } },
    },
  };

  const labels = samples.map((s) =>
    new Date(s.timestamp).toLocaleTimeString([], { hour12: false })
  );

  const resourceData = {
    labels,
    datasets: [
      {
        label: "CPU %",
        data: samples.map((s) => s.cpu_percent),
        borderColor: primaryStroke,
        backgroundColor: isDark ? "rgba(250,250,250,0.1)" : "rgba(9,9,11,0.08)",
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.25,
      },
      {
        label: "Memory %",
        data: samples.map((s) => s.memory_percent),
        borderColor: secondaryStroke,
        backgroundColor: "transparent",
        borderDash: [5, 4],
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.25,
      },
    ],
  };

  const latencyErrorData = {
    labels,
    datasets: [
      {
        label: "Latency (ms)",
        data: samples.map((s) => s.response_time_ms),
        borderColor: primaryStroke,
        backgroundColor: isDark ? "rgba(250,250,250,0.1)" : "rgba(9,9,11,0.08)",
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.25,
        yAxisID: "y",
      },
      {
        label: "Error Rate (%)",
        data: samples.map((s) => Number((s.error_rate * 100).toFixed(2))),
        borderColor: secondaryStroke,
        backgroundColor: "transparent",
        borderDash: [4, 4],
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.25,
        yAxisID: "y1",
      },
    ],
  };

  const latencyErrorOptions = {
    ...baseOptions,
    scales: {
      x: baseOptions.scales.x,
      y: {
        ...baseOptions.scales.y,
        position: "left",
        title: { display: true, text: "ms", color: tickColor },
      },
      y1: {
        ...baseOptions.scales.y,
        position: "right",
        grid: { drawOnChartArea: false },
        title: { display: true, text: "Error %", color: tickColor },
      },
    },
  };

  return (
    <div className="grid-charts">
      <div className="card" style={{ height: "310px" }}>
        <h3>CPU &amp; Memory Utilization (%)</h3>
        <div style={{ height: "240px" }}>
          <Line data={resourceData} options={baseOptions} />
        </div>
      </div>

      <div className="card" style={{ height: "310px" }}>
        <h3>Response Latency &amp; Error Rate</h3>
        <div style={{ height: "240px" }}>
          <Line data={latencyErrorData} options={latencyErrorOptions} />
        </div>
      </div>
    </div>
  );
}
