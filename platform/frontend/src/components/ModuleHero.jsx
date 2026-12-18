import AnimatedContent from "./AnimatedContent";
import MaskedHeading from "./MaskedHeading";

export default function ModuleHero({
  badge = "HEALX AI • MODULE",
  title,
  subtitle,
  actions = null,
}) {
  return (
    <AnimatedContent
      distance={36}
      duration={0.65}
      blur={3}
      trigger="mount"
      className="healx-module-hero-wrap"
    >
      <section className="healx-hero healx-module-hero" aria-label={`${title} header`}>
        <div className="healx-hero-top">
          <span className="badge">{badge}</span>
          {actions ? <div className="healx-hero-actions">{actions}</div> : null}
        </div>
        <MaskedHeading
          text={title}
          tag="h1"
          mediaType="image"
          src="/healx-mesh.svg"
          fillScale={1.3}
          parallax={26}
          reveal="scale"
          trigger="mount"
          spotlight
          spotlightRadius={160}
          outline
          outlineWidth={1.1}
          align="left"
          textScale={0.07}
          className="healx-module-hero-title"
        />
        {subtitle ? (
          <p className="muted" style={{ margin: "0.45rem 0 0", maxWidth: "68ch" }}>
            {subtitle}
          </p>
        ) : null}
      </section>
    </AnimatedContent>
  );
}
