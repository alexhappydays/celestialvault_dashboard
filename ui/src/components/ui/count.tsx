import { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';

/** A figure that counts from where it is to its value through a formatter. When live data changes it after
    the first render, it briefly glows in the accent so the change is noticed. */
export function Count({ value, format, duration = 1.1, delay = 0, className }: { value: number; format: (n: number) => string; duration?: number; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => format(v));
  const prev = useRef<number | null>(null);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (prev.current != null && prev.current !== value) setPulse((p) => p + 1);
    const first = prev.current == null;
    prev.current = value;
    if (reduce) { mv.set(value); return; }
    const c = animate(mv, value, { duration: first ? duration : Math.min(duration, 0.9), delay: first ? delay : 0, ease: [0.33, 1, 0.68, 1] });
    return () => c.stop();
  }, [value, duration, delay, reduce, mv]);
  return <motion.span key={pulse} className={`${className ?? ''} ${pulse ? 'flash' : ''}`}>{text}</motion.span>;
}
