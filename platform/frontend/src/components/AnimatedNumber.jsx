import { useEffect, useRef, useState } from "react";

export default function AnimatedNumber({ value = 0, decimals = null, suffix = "" }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(target);
  const prevRef = useRef(target);

  useEffect(() => {
    const start = prevRef.current;
    const end = target;
    if (start === end) {
      setDisplay(end);
      return undefined;
    }

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduceMotion) {
      prevRef.current = end;
      setDisplay(end);
      return undefined;
    }

    const duration = 350;
    let startTime = null;
    let rafId;

    function step(now) {
      if (startTime === null) {
        startTime = now;
      }
      const progress = Math.max(0, Math.min(1, (now - startTime) / duration));
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = start + (end - start) * eased;
      setDisplay(current);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevRef.current = end;
        setDisplay(end);
      }
    }

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [target]);

  const inferredDecimals =
    decimals !== null
      ? decimals
      : Number.isInteger(target)
      ? 0
      : Math.min(3, (String(target).split(".")[1] || "").length);

  const formatted =
    inferredDecimals === 0
      ? Math.round(display).toString()
      : Number(display.toFixed(inferredDecimals)).toString();

  return (
    <>
      {formatted}
      {suffix}
    </>
  );
}
