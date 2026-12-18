import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import AnimatedContent from "../components/AnimatedContent";
import ModuleHero from "../components/ModuleHero";
import PixelCard from "../components/PixelCard";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";

export default function UserPremiumPlansPage({ addToast }) {
  const { user, plan, updatePlan } = useAuth();
  const { theme } = useTheme() || { theme: "dark" };
  const tone = theme === "light" ? "light" : "dark";
  const [plans, setPlans] = useState([]);
  const [billingHistory, setBillingHistory] = useState([]);
  const [billing, setBilling] = useState("monthly");
  const [checkoutPlan, setCheckoutPlan] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function loadAll() {
    try {
      const [planList, billData] = await Promise.all([
        api.getPlans(),
        api.getUserBilling().catch(() => ({ history: [] })),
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
      <ModuleHero
        badge="HEALX AI • PLANS & BILLING"
        title="Premium Plans"
        subtitle="Unlock 24/7 autonomous MAPE-K monitoring, custom recovery webhooks, personal alerts, and billing receipts."
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <span className="muted">Current Plan:</span>
            <StatusBadge value={plan} />
            <Link to="/monitor" className="btn btn-primary btn-sm">
              Open 24/7 Monitor →
            </Link>
          </div>
        }
      />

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
        {plans.map((p, idx) => {
          const price = billing === "annual" ? p.annual_price : p.monthly_price;
          const isCurrent = plan === p.id;
          const isFeatured = Boolean(p.highlighted);
          const isEnterprise = p.id === "enterprise";
          return (
            <PixelCard
              key={p.id}
              variant={isFeatured ? "blue" : "default"}
              colors={
                tone === "light"
                  ? isFeatured
                    ? ["#0c4a6e", "#0369a1", "#18181b"]
                    : ["#18181b", "#52525b", "#a1a1aa"]
                  : isFeatured
                  ? ["#f8fafc", "#e2e8f0", "#7dd3fc"]
                  : ["#f8fafc", "#f1f5f9", "#cbd5e1"]
              }
              glowColor={tone === "light" ? "#71717a" : "#cbd5e1"}
              shape={isEnterprise ? "diamond" : "square"}
              origin={isFeatured ? "pointer" : "center"}
              gap={5}
              pixelSize={2}
              speed={isFeatured ? 42 : 32}
              revealDuration={600}
              spotlight={0.55}
              glow={isFeatured ? 0.65 : 0.45}
              opacity={isFeatured ? 0.42 : 0.32}
              fade={0.68}
              trigger="hover"
              radius={18}
              clickPulse
              intro
              introDelay={idx * 100}
              theme={tone}
              className={`pixel-card--payment pricing-card${isFeatured ? " pricing-featured" : ""}`}
            >
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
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
                  {p.features.map((feat, fIdx) => (
                    <li key={fIdx} style={{ fontSize: "0.85rem" }}>{feat}</li>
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
            </PixelCard>
          );
        })}
      </AnimatedContent>

      {checkoutPlan && (
        <PixelCard
          colors={tone === "light" ? ["#18181b", "#52525b", "#a1a1aa"] : ["#f8fafc", "#f1f5f9", "#cbd5e1"]}
          glowColor={tone === "light" ? "#71717a" : "#cbd5e1"}
          shape="square"
          origin="center"
          gap={5}
          pixelSize={2}
          speed={35}
          revealDuration={600}
          spotlight={0.5}
          glow={0.55}
          opacity={0.35}
          fade={0.7}
          trigger="always"
          radius={18}
          clickPulse
          intro
          theme={tone}
          className="pixel-card--checkout"
          style={{ marginTop: "1.25rem", marginBottom: "1.25rem" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <h3 style={{ margin: 0 }}>Confirm Monitoring Subscription &amp; Payment</h3>
            <span className="badge">{billing.toUpperCase()}</span>
          </div>
          <p className="muted" style={{ marginTop: "0.55rem" }}>
            Activating <strong>{checkoutPlan.name}</strong> ({billing} billing at{" "}
            <strong>
              ${billing === "annual" ? checkoutPlan.annual_price : checkoutPlan.monthly_price}/mo
            </strong>
            ) for your web application monitoring account.
          </p>
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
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
        </PixelCard>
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
