import { useEffect, useRef } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "motion/react";

interface AnimatedNumberProps {
  value: number;
  suffix?: string;
  className?: string;
}

export function AnimatedNumber({ value, suffix = "", className = "" }: AnimatedNumberProps) {
  const safeVal = Number.isFinite(value) ? value : 0;
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const mv = useMotionValue(safeVal);
  const spring = useSpring(mv, { stiffness: 180, damping: 28, mass: 0.7 });

  useEffect(() => {
    if (reduced) {
      if (ref.current) ref.current.textContent = `${Math.round(safeVal)}${suffix}`;
      return;
    }
    mv.set(safeVal);
  }, [safeVal, suffix, reduced, mv]);

  useEffect(() => {
    if (reduced) return;
    const unsub = spring.on("change", (latest) => {
      if (ref.current) {
        ref.current.textContent = `${Math.round(latest)}${suffix}`;
      }
    });
    return unsub;
  }, [spring, suffix, reduced]);

  return (
    <span ref={ref} className={`tabular ${className}`}>
      {Math.round(safeVal)}
      {suffix}
    </span>
  );
}
