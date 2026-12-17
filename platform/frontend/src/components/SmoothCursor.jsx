import { useEffect, useRef } from "react";
import { useTheme } from "../hooks/useTheme";

const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, label, [role="button"], [role="tab"]';

export default function SmoothCursor({
  trailCount = 14,
  hoverScale = 0.58,
  pressScale = 0.78,
  zIndex = 99999,
}) {
  const { theme } = useTheme();
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") return undefined;

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarsePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches;
    if (reducedMotion || coarsePointer) return undefined;

    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();

    const target = { x: -100, y: -100 };
    const nodes = Array.from({ length: trailCount }, () => ({
      x: -100,
      y: -100,
      vx: 0,
      vy: 0,
    }));

    let visible = false;
    let hovering = false;
    let pressed = false;
    let scale = 1;
    let rafId = 0;

    function getInkColor() {
      const cssToken = getComputedStyle(document.documentElement)
        .getPropertyValue("--text-primary")
        .trim();
      if (cssToken) return cssToken;
      return theme === "light" ? "#09090b" : "#fafafa";
    }

    function onPointerMove(e) {
      if (e.pointerType === "touch") return;
      target.x = e.clientX;
      target.y = e.clientY;
      if (!visible) {
        for (const n of nodes) {
          n.x = target.x;
          n.y = target.y;
        }
        visible = true;
      }
      const el = e.target;
      hovering = Boolean(el && typeof el.closest === "function" && el.closest(INTERACTIVE_SELECTOR));
    }

    function onPointerDown(e) {
      if (e.pointerType === "touch") return;
      pressed = true;
    }

    function onPointerUp() {
      pressed = false;
    }

    function onPointerLeave() {
      visible = false;
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);

      if (visible) {
        const ink = getInkColor();
        const desiredScale = pressed ? pressScale : hovering ? hoverScale : 1;
        scale += (desiredScale - scale) * 0.22;

        // Spring chain physics: head tracks pointer smoothly; tail follows with fluid lag
        const stiffness = 0.34;
        const damping = 0.62;
        for (let i = 0; i < nodes.length; i += 1) {
          const leader = i === 0 ? target : nodes[i - 1];
          const node = nodes[i];
          const ax = (leader.x - node.x) * stiffness;
          const ay = (leader.y - node.y) * stiffness;
          node.vx = (node.vx + ax) * damping;
          node.vy = (node.vy + ay) * damping;
          node.x += node.vx;
          node.y += node.vy;
        }

        const speed = Math.hypot(nodes[0].vx, nodes[0].vy);
        const velocityBoost = Math.min(2.4, speed * 0.06);

        // Soft outer halo trail
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = ink;
        ctx.shadowColor = ink;
        ctx.shadowBlur = 8;

        for (let i = 1; i < nodes.length; i += 1) {
          const prev = nodes[i - 1];
          const curr = nodes[i];
          const progress = 1 - i / nodes.length;
          ctx.globalAlpha = progress * 0.32;
          ctx.lineWidth = Math.max(0.8, (5.5 + velocityBoost) * progress * scale);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
        }

        // Crisp inner core cursor node
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(nodes[0].x, nodes[0].y, 3.2 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    }

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [theme, trailCount, hoverScale, pressScale]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="smooth-cursor-canvas"
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
        zIndex,
      }}
    />
  );
}
