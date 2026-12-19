import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { IN_OUT } from '@/lib/utils';

export interface PillItem<T extends string> { id: T; label: string; count?: number }

/** Corbel's ink tabs: the pill's two edges travel separately, stretching toward the new tab, and the
    label turns light exactly where the pill's edge passes (a clipped copy of the row sits on top). */
export function PillTabs<T extends string>({ items, value, onSelect, label }: { items: PillItem<T>[]; value: T | null; onSelect: (v: T) => void; label: string }) {
  const track = useRef<HTMLDivElement>(null);
  const l = useMotionValue(0), r = useMotionValue(0), t = useMotionValue(0), b = useMotionValue(0), op = useMotionValue(0);
  const clip = useTransform([l, r, t, b], ([a, c, d, e]) => `inset(${d}px ${c}px ${e}px ${a}px round 999px)`);
  const prev = useRef<[number, number] | null>(null);
  const reduce = useReducedMotion();
  const place = useCallback((animated: boolean) => {
    const box = track.current; if (!box) return;
    const el = value ? box.querySelector<HTMLElement>(`[data-tab="${value}"]`) : null;
    if (!el || !el.offsetWidth) { animate(op, 0, { duration: 0.2 }); prev.current = null; return; }
    const W = box.scrollWidth, H = box.offsetHeight, L0 = el.offsetLeft, R0 = W - (el.offsetLeft + el.offsetWidth);
    t.set(el.offsetTop); b.set(H - (el.offsetTop + el.offsetHeight));
    const p = prev.current; prev.current = [L0, R0];
    if (!animated || reduce || !p) { l.set(L0); r.set(R0); op.set(1); return; }
    const right = L0 > p[0];
    animate(l, L0, { duration: right ? 0.55 : 0.36, ease: right ? IN_OUT : [0.22, 1, 0.36, 1] });
    animate(r, R0, { duration: right ? 0.36 : 0.55, ease: right ? [0.22, 1, 0.36, 1] : IN_OUT });
  }, [value, reduce, l, r, t, b, op]);
  useLayoutEffect(() => { place(true); }, [place]);
  useEffect(() => { const box = track.current; if (!box) return; const ro = new ResizeObserver(() => place(false)); ro.observe(box); return () => ro.disconnect(); }, [place]);
  const row = (copy: boolean) => items.map((it) => {
    const on = it.id === value;
    const inner = <>{it.label}{it.count ? <span className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-4 ${copy ? 'bg-black/12' : 'well'}`}>{it.count}</span> : null}</>;
    const cls = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2.5 text-[13.5px] font-semibold';
    return copy ? <span key={it.id} className={cls}>{inner}</span> : (
      <button key={it.id} type="button" data-tab={it.id} aria-current={on ? 'page' : undefined} onClick={() => onSelect(it.id)} className={`${cls} relative z-[1] transition-colors ${on ? '' : 'muted hover:bg-[var(--well)] hover:text-[var(--ink)]'}`}>{inner}</button>
    );
  });
  return (
    <nav aria-label={label} className="glass noscroll min-w-0 max-w-full overflow-x-auto rounded-full">
      <div ref={track} className="relative flex w-max gap-0.5 p-1">
        {row(false)}
        <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2] flex gap-0.5 bg-[var(--pill)] p-1 text-[var(--on-pill)]" style={{ clipPath: clip, opacity: op }}>{row(true)}</motion.span>
      </div>
    </nav>
  );
}
