import { useEffect, useState } from "react";
import { Bar } from "react-chartjs-2";
import "../charts/chartSetup";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import AnimatedNumber from "../components/AnimatedNumber";
import ModuleHero from "../components/ModuleHero";
import StatusBadge from "../components/StatusBadge";
import { useTheme } from "../hooks/useTheme";

export default function AdminUsersPage({ liveTick }) {
  const { theme } = useTheme();
  const isDark = theme !== "light";
  const [data, setData] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);

  useEffect(() => {
    api.getAdminUsers().then(setData);
  }, [liveTick]);

  const summary = data?.summary || {};
  const users = data?.users || [];
  const subscriptions = data?.subscription_history || [];

  const tickColor = isDark ? "#a1a1aa" : "#52525b";
  const gridColor = isDark ? "rgba(255,255,255,0.07)" : "rgba(9,9,11,0.08)";

  const planChartData = {
    labels: ["Free Plan", "Pro ($29/mo)", "Enterprise ($99/mo)"],
    datasets: [
      {
        label: "Users by Plan",
        data: [
          summary.free_users ?? 0,
          summary.pro_users ?? 0,
          summary.enterprise_users ?? 0,
        ],
        backgroundColor: isDark ? ["#52525b", "#a1a1aa", "#fafafa"] : ["#a1a1aa", "#52525b", "#09090b"],
        borderRadius: 6,
      },
    ],
  };

  return (
    <div>
      <ModuleHero
        badge="HEALX AI • SUBSCRIBER INTELLIGENCE"
        title="Users & Plans"
        subtitle="Track registered users by plan, active 24/7 monitored websites, estimated MRR, and subscription audit history."
      />

      <AnimatedContent className="grid-cards" distance={45} duration={0.65} stagger={0.08} trigger="mount">
        <div className="card">
          <div className="muted">Registered Users</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary.customer_users ?? 0} />
          </div>
          <div className="muted">Free: {summary.free_users ?? 0} | Paid: {summary.paid_subscribers ?? 0}</div>
        </div>
        <div className="card">
          <div className="muted">Paid Plan Subscribers</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary.paid_subscribers ?? 0} />
          </div>
          <div className="muted">
            Pro: {summary.pro_users ?? 0} | Enterprise: {summary.enterprise_users ?? 0}
          </div>
        </div>
        <div className="card">
          <div className="muted">Estimated Monthly MRR</div>
          <div className="kpi-value">
            $<AnimatedNumber value={summary.estimated_mrr_usd ?? 0} />
          </div>
          <div className="muted">From active user subscriptions</div>
        </div>
        <div className="card">
          <div className="muted">User Activity</div>
          <div className="kpi-value">
            <AnimatedNumber value={summary.user_monitored_apps ?? 0} />
          </div>
          <div className="muted">
            24/7 Apps • {summary.total_url_checks ?? 0} URL Check(s)
          </div>
        </div>
      </AnimatedContent>

      <AnimatedContent distance={45} duration={0.65} delay={0.12} trigger="mount">
      <div className="grid-charts">
        <div className="card" style={{ height: "300px" }}>
          <h3>Subscribers by Plan Tier</h3>
          <div style={{ height: "230px" }}>
            <Bar
              data={planChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  x: { ticks: { color: tickColor }, grid: { color: gridColor } },
                  y: { beginAtZero: true, ticks: { stepSize: 1, color: tickColor }, grid: { color: gridColor } },
                },
              }}
            />
          </div>
        </div>

        <div className="card">
          <h3>Selected User History</h3>
          {!selectedUser ? (
            <p className="muted">Click <strong>History</strong> on any user row below to inspect their 24/7 monitored apps and plan purchases.</p>
          ) : (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                <strong>{selectedUser.email}</strong>
                <StatusBadge value={selectedUser.plan} />
              </div>
              <div className="muted" style={{ marginBottom: "0.75rem" }}>
                Joined: {new Date(selectedUser.created_at).toLocaleString()} | Last Login:{" "}
                {selectedUser.last_login_at ? new Date(selectedUser.last_login_at).toLocaleString() : "Never"}
              </div>
              <strong style={{ fontSize: "0.84rem" }}>
                24/7 Monitored Apps ({selectedUser.monitored_apps_count})
              </strong>
              <ul style={{ paddingLeft: "1.1rem", margin: "0.3rem 0 0.75rem", fontSize: "0.84rem" }}>
                {selectedUser.monitored_apps.length === 0 ? (
                  <li className="muted">None</li>
                ) : (
                  selectedUser.monitored_apps.map((a) => (
                    <li key={a.id}>
                      {a.name} — <code>{a.health_url}</code> ({a.status})
                    </li>
                  ))
                )}
              </ul>
              <strong style={{ fontSize: "0.84rem" }}>Plan Purchase History</strong>
              <ul style={{ paddingLeft: "1.1rem", margin: "0.3rem 0 0.75rem", fontSize: "0.84rem" }}>
                {selectedUser.subscription_history.length === 0 ? (
                  <li className="muted">No plan changes recorded</li>
                ) : (
                  selectedUser.subscription_history.map((s) => (
                    <li key={s.id}>
                      {s.previous_plan} → <strong>{s.plan_id}</strong> (${s.amount_usd}/{s.billing_cycle}) on{" "}
                      {new Date(s.subscribed_at).toLocaleString()}
                    </li>
                  ))
                )}
              </ul>
              <strong style={{ fontSize: "0.84rem" }}>
                URL Health Checks ({selectedUser.url_checks_count ?? 0})
              </strong>
              <ul style={{ paddingLeft: "1.1rem", margin: "0.3rem 0 0", fontSize: "0.84rem" }}>
                {(selectedUser.url_checks || []).length === 0 ? (
                  <li className="muted">No URL checks run yet</li>
                ) : (
                  selectedUser.url_checks.map((c) => (
                    <li key={c.id}>
                      <code>{c.discovered_health_url}</code> — {c.status} ({c.health_score}/100) on{" "}
                      {new Date(c.checked_at).toLocaleString()}
                    </li>
                  ))
                )}
              </ul>
            </div>
          )}
        </div>
      </div>

      <div className="card table-wrap" style={{ marginBottom: "1.25rem" }}>
        <h3>All Registered Users</h3>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Email</th>
              <th>Plan</th>
              <th>URL Checks</th>
              <th>24/7 Apps</th>
              <th>Joined</th>
              <th>Last Login</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan="9" className="muted">
                  No users registered yet. New users who sign up in the User Portal will appear here.
                </td>
              </tr>
            ) : (
              users.map((u) => (
                <tr key={u.id}>
                  <td>#{u.id}</td>
                  <td>{u.full_name}</td>
                  <td>{u.email}</td>
                  <td><StatusBadge value={u.plan} /></td>
                  <td>{u.url_checks_count ?? 0}</td>
                  <td>{u.monitored_apps_count}</td>
                  <td>{new Date(u.created_at).toLocaleDateString()}</td>
                  <td>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "-"}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSelectedUser(u)}
                    >
                      History
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card table-wrap">
        <h3>Complete Plan Purchase &amp; Upgrade History</h3>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>User Email</th>
              <th>Plan Change</th>
              <th>Billing Cycle</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {subscriptions.length === 0 ? (
              <tr>
                <td colSpan="5" className="muted">No plan upgrades recorded yet.</td>
              </tr>
            ) : (
              subscriptions.map((s) => (
                <tr key={s.id}>
                  <td>{new Date(s.subscribed_at).toLocaleString()}</td>
                  <td>{s.user_email}</td>
                  <td>
                    <code>{s.previous_plan}</code> → <code>{s.plan_id}</code>
                  </td>
                  <td>{s.billing_cycle}</td>
                  <td><strong>${s.amount_usd}</strong></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      </AnimatedContent>
    </div>
  );
}
