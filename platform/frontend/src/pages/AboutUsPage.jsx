import AnimatedContent from "../components/AnimatedContent";
import Contact2 from "../components/Contact2";
import ModuleHero from "../components/ModuleHero";

export const ABOUT_PILLARS = [
  {
    tag: "01 • OBSERVE",
    title: "Continuous Health & Telemetry",
    desc: "Sub-second HTTP probing, Docker SDK container telemetry, latency histograms, and PostgreSQL/Supabase metric storage.",
  },
  {
    tag: "02 • DIAGNOSE",
    title: "ML Anomaly & Root-Cause Engine",
    desc: "Rolling Z-score & IsolationForest detection paired with rule-based root-cause classification and Gemini AI incident playbooks.",
  },
  {
    tag: "03 • HEAL",
    title: "Autonomous MAPE-K Recovery",
    desc: "Automated service restarts, rollbacks, DB reconnection, and Nginx upstream rerouting verified by live health probes.",
  },
];

export function AboutUsContent({ addToast }) {
  return (
    <>
      <AnimatedContent
        className="grid-cards"
        distance={32}
        duration={0.55}
        stagger={0.07}
        trigger="mount"
        style={{ marginBottom: "1.25rem" }}
      >
        {ABOUT_PILLARS.map((pillar) => (
          <div key={pillar.tag} className="card">
            <span className="badge">{pillar.tag}</span>
            <h3 style={{ margin: "0.75rem 0 0.4rem" }}>{pillar.title}</h3>
            <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
              {pillar.desc}
            </p>
          </div>
        ))}
      </AnimatedContent>

      <AnimatedContent distance={35} duration={0.6} delay={0.08} trigger="mount">
        <Contact2 addToast={addToast} />
      </AnimatedContent>
    </>
  );
}

export default function AboutUsPage({ addToast }) {
  return (
    <div>
      <ModuleHero
        badge="HEALX AI • ABOUT US"
        title="About Us"
        subtitle="Building autonomous self-healing infrastructure that detects, diagnoses, and recovers mission-critical web applications before downtime impacts users."
      />
      <AboutUsContent addToast={addToast} />
    </div>
  );
}
