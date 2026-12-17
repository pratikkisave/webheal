import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";

export default function UserPremiumPlansPage({ addToast }) {
  const { user, plan, updatePlan } = useAuth();
  const [plans, setPlans] = useState([]);
  const [billingHistory, setBillingHistory] = useState([]);
  const [billing, setBilling] = useState("monthly");
  const [checkoutPlan, setCheckoutPlan] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function loadAll() {
    try {
      const [planList, billData] = await Promise.all([
        api.getPlans(),
        user ? api.getUserBilling() : Promise.resolve({ history: [] }),
      ]);
      setPlans(planList);
      setBillingHistory(billData?.history || []);
    } catch (err) {
      addToast?.("Error", err.message, "error");
    }
  }

  useEffect(() => {
    loadAll();
  }, [user]);

  async function handleConfirmPurchase() {
    if (!checkoutPlan) return;
    if (!user) {
      addToast?.("Sign In Required", "Click 'Sign In / Admin' in the topbar to activate a paid subscription.", "info");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await api.subscribePlan(checkoutPlan.id, billing);
      updatePlan(updated.plan);
      addToast?.(
        "Plan Updated",
        `Your account is now on ${checkoutPlan.name} (${billing}).`,
        "success"
      );
      setCheckoutPlan(null);
      loadAll();
    } catch (err) {
      addToast?.("Upgrade Failed", err.message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Premium Web Application Monitoring &amp; Billing</h1>
          <div className="muted">
            Unlock 24/7 autonomous MAPE-K monitoring, custom recovery webhooks, personal alerts &amp; billing receipts
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          <span className="muted">Current Plan:</span>
          <StatusBadge value={plan} />
          {(plan === "pro" || plan === "enterprise") && (
            <Link to="/monitor" className="btn btn-primary btn-sm">
              Open 24/7 Monitor →
            </Link>
          )}
        </div>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1.25rem" }}>
        <button
          type="button"
          className={`btn btn-sm${billing === "monthly" ? " btn-primary" : ""}`}
          onClick={() => setBilling("monthly")}
        >
          Monthly Billing
        </button>
        <button
          type="button"
          className={`btn btn-sm${billing === "annual" ? " btn-primary" : ""}`}
          onClick={() => setBilling("annual")}
        >
          Annual Billing (Save 17%)
        </button>
      </div>

      <AnimatedContent
        className="grid-cards"
        distance={56}
        duration={0.75}
        stagger={0.09}
        scale={0.97}
        trigger="mount"
        style={{ alignItems: "stretch" }}
      >
        {plans.map((p) => {
          const price = billing === "annual" ? p.annual_price : p.monthly_price;
          const isCurrent = plan === p.id;
          const isFeatured = Boolean(p.highlighted);
          return (
            <div
              key={p.id}
              className={`card pricing-card${isFeatured ? " pricing-featured" : ""}`}
              style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}
            >
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h2 style={{ margin: 0 }}>{p.name}</h2>
                  {isFeatured && <span className="badge">RECOMMENDED</span>}
                </div>
                <p className="muted" style={{ marginTop: "0.4rem" }}>{p.tagline}</p>

                <div className="kpi-value" style={{ margin: "0.85rem 0" }}>
                  ${price}
                  <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 500 }}>
                    /mo
                  </span>
                </div>

                <ul style={{ paddingLeft: "1.15rem", margin: "0 0 1.25rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                  {p.features.map((feat, idx) => (
                    <li key={idx} style={{ fontSize: "0.85rem" }}>{feat}</li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                className={`btn${isFeatured || !isCurrent ? " btn-primary" : ""}`}
                disabled={isCurrent}
                onClick={() => setCheckoutPlan(p)}
              >
                {isCurrent
                  ? "Current Active Plan"
                  : price === 0
                  ? "Downgrade to Starter"
                  : `Buy ${p.name} ($${price}/mo)`}
              </button>
            </div>
          );
        })}
      </AnimatedContent>

      {checkoutPlan && (
        <div className="card" style={{ marginTop: "1.25rem", marginBottom: "1.25rem", borderColor: "var(--text-primary)" }}>
          <h3>Confirm Monitoring Subscription</h3>
          <p className="muted">
            Activating <strong>{checkoutPlan.name}</strong> ({billing} billing at{" "}
            <strong>
              ${billing === "annual" ? checkoutPlan.annual_price : checkoutPlan.monthly_price}/mo
            </strong>
            ) for your web application monitoring account.
          </p>
          <div style={{ display: "flex", gap: "0.6rem" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={submitting}
              onClick={handleConfirmPurchase}
            >
              {submitting ? "Activating..." : "Confirm & Buy Premium"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setCheckoutPlan(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="card table-wrap" style={{ marginTop: "1.25rem" }}>
        <h3>My Subscription &amp; Billing History</h3>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Change</th>
              <th>Billing Cycle</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {billingHistory.length === 0 ? (
              <tr>
                <td colSpan="4" className="muted">No plan transactions yet.</td>
              </tr>
            ) : (
              billingHistory.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.subscribed_at).toLocaleString()}</td>
                  <td>
                    <code>{item.previous_plan}</code> → <code>{item.plan_id}</code>
                  </td>
                  <td>{item.billing_cycle}</td>
                  <td><strong>${item.amount_usd}</strong></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
