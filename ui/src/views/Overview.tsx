import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from 'motion/react';
import { ArrowRight, Info, Undo2, Ban, Sparkles, PackageOpen } from 'lucide-react';
import { useApp } from '@/lib/store';
import { PLATFORM_IDS, type AppState, type Dashboard, type Day, type Platform } from '@/lib/api';
import { ago, delta, gbp, gbp0, gbpK, niceMax, num } from '@/lib/format';
import { CALM, EXPO, IN_OUT } from '@/lib/utils';
import { Count } from '@/components/ui/count';
import { Delta } from '@/components/ui/delta';
import { Land } from '@/components/ui/land';
import { useSheen } from '@/components/ui/sheen';

const pctTxt = (n: number) => `${Math.round(n)}%`;

/* ------------------------------------------------------------------ buckets: days, weeks or months */
interface Bucket { label: string; long: string; from: string; sales: Partial<Record<Platform, number>>; total: number; orders: number; refunds: number }
function bucketise(days: Day[]): Bucket[] {
  const unit = days.length > 190 ? 'month' : days.length > 45 ? 'week' : 'day';
  const out: Bucket[] = [];
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
  for (const d of days) {
    const date = new Date(`${d.day}T12:00:00Z`);
    const key = unit === 'month' ? d.day.slice(0, 7) : unit === 'week' ? new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400e3).toISOString().slice(0, 10) : d.day;
    let b = out[out.length - 1];
    if (!b || b.from !== key) {
      b = { from: key, label: unit === 'month' ? fmt(`${key}-15`, { month: 'short' }) : fmt(key, { day: 'numeric', month: 'short' }), long: unit === 'month' ? fmt(`${key}-15`, { month: 'long', year: 'numeric' }) : unit === 'week' ? `Week of ${fmt(key, { day: 'numeric', month: 'long' })}` : fmt(key, { weekday: 'long', day: 'numeric', month: 'long' }), sales: {}, total: 0, orders: 0, refunds: 0 };
      out.push(b);
    }
    for (const [p, v] of Object.entries(d.sales)) { b.sales[p as Platform] = (b.sales[p as Platform] || 0) + (v || 0); b.total += v || 0; }
    b.orders += d.orders; b.refunds += d.refunds || 0;
  }
  return out;
}

/* ------------------------------------------------------------------ small visuals inside the tiles */
function MiniBars({ values, delay }: { values: number[]; delay: number }) {
  const max = Math.max(1, ...values);
  return (
    <span className="flex h-[42px] items-stretch gap-[5px]">
      {values.map((v, i) => (
        <span key={i} className="well relative w-[13px] overflow-hidden rounded-[5px]">
          <motion.span className="absolute inset-0 rounded-[5px]" style={{ background: i === values.length - 1 ? 'var(--ink)' : 'color-mix(in srgb, var(--ink) 32%, transparent)' }}
            initial={{ y: '100%' }} animate={{ y: `${(1 - Math.min(1, (v * 0.92) / max)) * 100}%` }} transition={{ duration: 1, ease: EXPO, delay: delay + i * 0.08 }} />
        </span>
      ))}
    </span>
  );
}
function Spark({ values, delay }: { values: number[]; delay: number }) {
  const id = useId().replace(/:/g, '');
  const pts = values.length > 1 ? values : [0, 0];
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const xy = pts.map((v, i) => [4 + i * (76 / (pts.length - 1)), 34 - ((v - lo) / span) * 28] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const end = xy[xy.length - 1] ?? [80, 20];
  return (
    <svg viewBox="0 0 84 40" className="h-10 w-[84px] overflow-visible">
      <defs><linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: 'var(--accent)', stopOpacity: 0.3 }} /><stop offset="1" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} /></linearGradient></defs>
      <motion.path d={`${line} L80 40 L4 40 Z`} fill={`url(#${id}g)`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: delay + 0.6 }} />
      <motion.path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.3, ease: IN_OUT, delay }} />
      <motion.circle cx={end[0]} cy={end[1]} r={3.2} fill="var(--surface)" stroke="var(--accent)" strokeWidth={2.2} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ duration: 0.5, ease: CALM, delay: delay + 1.15 }} />
    </svg>
  );
}
function MiniRing({ share, delay }: { share: number; delay: number }) {
  return (
    <span className="relative h-[46px] w-[46px]">
      <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
        <circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--well)" />
        <motion.circle cx="22" cy="22" r="17" pathLength={1} strokeDasharray="1 1" fill="none" strokeWidth={5} stroke="var(--accent)" strokeLinecap="round" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 1 - Math.max(0, Math.min(1, share)), opacity: share > 0 ? 1 : 0 }} transition={{ duration: 1.4, ease: IN_OUT, delay }} />
      </svg>
      <b className="absolute inset-0 grid place-items-center text-[11px] font-semibold"><Count value={share * 100} format={pctTxt} duration={1.4} delay={delay} /></b>
    </span>
  );
}
function Equaliser({ values, delay }: { values: number[]; delay: number }) {
  const max = Math.max(1, ...values);
  return (
    <span className="flex h-[42px] items-stretch gap-[3px]">
      {values.map((v, i) => (
        <span key={i} className="well relative w-[5px] overflow-hidden rounded-[3px]">
          <motion.span className="absolute inset-0 rounded-[3px]" style={{ background: i === values.length - 1 ? 'var(--accent)' : 'color-mix(in srgb, var(--ink) 30%, transparent)' }}
            initial={{ y: '100%' }} animate={{ y: `${(1 - v / max) * 100}%` }} transition={{ duration: 0.9, ease: EXPO, delay: delay + i * 0.04 }} />
        </span>
      ))}
    </span>
  );
}

function InfoDot({ text }: { text: string }) {
  return <span className="faint inline-grid place-items-center rounded-full" tabIndex={0} role="note" aria-label={text} title={text}><Info size={14} aria-hidden="true" /></span>;
}

function Tile({ i, lead = false, label, tip, value, format, d, invertDelta, foot, onFoot, children }: {
  i: number; lead?: boolean; label: string; tip: string; value: number; format: (n: number) => string; d: number | null; invertDelta?: boolean; foot: ReactNode; onFoot?: () => void; children: ReactNode;
}) {
  const sheen = useSheen<HTMLElement>();
  // The entrance runs on the wrapper; the hover lift is CSS on the card, so leaving it never waits on the entrance delay.
  return (
    <motion.div className="min-w-0" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: CALM, delay: 0.2 + i * 0.08 }}>
      <article {...sheen} className={`${lead ? 'lead' : 'glass'} sheen lift grid h-full min-w-0 gap-3 px-5 pb-4 pt-[18px]`}>
        <h2 className="muted flex items-center gap-1.5 text-[12.5px] font-semibold">{label} <InfoDot text={tip} /></h2>
        <div className="flex items-end justify-between gap-3">
          <div className="grid min-w-0 gap-2">
            <p className="whitespace-nowrap text-[27px] font-semibold leading-[1.1] tracking-[-0.025em]"><Count value={value} format={format} duration={1.3} delay={0.4} /></p>
            <p className="faint flex min-h-5 flex-wrap items-center gap-1.5 text-[12.5px]">{d == null ? <span>no earlier period to compare</span> : <><Delta v={d} invert={invertDelta} /><span>vs the period before</span></>}</p>
          </div>
          <div className="flex h-11 w-[84px] flex-none items-end justify-end" aria-hidden="true">{children}</div>
        </div>
        <button type="button" onClick={onFoot} disabled={!onFoot} className="muted inline-flex w-full items-center gap-1.5 border-t border-dashed border-[var(--line-2)] pt-2.5 text-left text-[12.5px] font-semibold underline decoration-[var(--line-2)] underline-offset-[3px] transition-[text-decoration-color] enabled:hover:decoration-current disabled:no-underline">{foot}</button>
      </article>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ margin gauge: one tweened value drives arc, knob, ticks and figure */
const TICKS = 31, ARC = 'M30 125 A90 90 0 0 1 210 125';
const TICK_LINES = Array.from({ length: TICKS }, (_, i) => {
  const a = Math.PI - (i / (TICKS - 1)) * Math.PI, r1 = 104, r2 = i % 5 === 0 ? 113 : 109;
  return { x1: 120 + r1 * Math.cos(a), y1: 125 - r1 * Math.sin(a), x2: 120 + r2 * Math.cos(a), y2: 125 - r2 * Math.sin(a) };
});
function Gauge({ value, label }: { value: number; label: string }) {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const v = useMotionValue(0), first = useRef(true);
  const clamped = Math.max(0, Math.min(100, value));
  useEffect(() => { if (reduce) { v.set(clamped); return; } const c = animate(v, clamped, { duration: 1.6, delay: first.current ? 0.45 : 0, ease: IN_OUT }); first.current = false; return () => c.stop(); }, [clamped, reduce, v]);
  const off = useTransform(v, (x) => 1 - x / 100);   // dash 1 / gap 1 over a path of length 1: no zero-length dash, no stray cap
  const kx = useTransform(v, (x) => 120 + 90 * Math.cos(Math.PI - (x / 100) * Math.PI));
  const ky = useTransform(v, (x) => 125 - 90 * Math.sin(Math.PI - (x / 100) * Math.PI));
  const txt = useTransform(v, (x) => `${Math.round(x)}%`);
  const [lit, setLit] = useState(-1);
  useMotionValueEvent(v, 'change', (x) => { const n = x > 0.5 ? Math.round((x / 100) * (TICKS - 1)) : -1; setLit((p) => (p === n ? p : n)); });
  return (
    <div className="relative mx-auto mt-1 w-full max-w-[290px]">
      <svg viewBox="0 0 240 136" className="block h-auto w-full overflow-visible" role="img" aria-label={`${label}: ${Math.round(value)}%`}>
        <defs><linearGradient id={`${id}g`} x1="0" x2="1" y1="0" y2="0"><stop offset="0" style={{ stopColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' }} /><stop offset="1" style={{ stopColor: 'var(--accent)' }} /></linearGradient></defs>
        {TICK_LINES.map((t, i) => <line key={i} {...t} stroke="var(--ink)" strokeWidth={2} strokeLinecap="round" style={{ opacity: i <= lit ? 0.8 : 0.12, transition: 'opacity .25s' }} />)}
        <path d={ARC} fill="none" stroke="var(--well)" strokeWidth={16} strokeLinecap="round" />
        <motion.path d={ARC} pathLength={1} strokeDasharray="1 1" fill="none" stroke={`url(#${id}g)`} strokeWidth={16} strokeLinecap="round" style={{ strokeDashoffset: off, opacity: clamped > 0 ? 1 : 0 }} />
        <motion.circle r={10} cx={kx} cy={ky} fill="var(--surface)" stroke="var(--accent)" strokeWidth={3} />
        <motion.circle r={4} cx={kx} cy={ky} fill="var(--accent)" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 grid justify-items-center gap-0.5">
        {value < 0 ? <b className="text-[34px] font-semibold leading-none tracking-[-0.035em] text-[var(--down)]">{Math.round(value)}%</b> : <motion.b className="text-[34px] font-semibold leading-none tracking-[-0.035em]">{txt}</motion.b>}
        <small className="faint text-xs">{label}</small>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ sales chart: a lens glides between buckets */
function SalesChart({ buckets, P }: { buckets: Bucket[]; P: AppState['platforms'] }) {
  const n = Math.max(1, buckets.length);
  const last = buckets.length - 1;
  const start = Math.max(0, buckets.map((x) => x.total > 0).lastIndexOf(true));   // open on the latest period with sales
  const [pinned, setPinned] = useState(start);
  const [shown, setShown] = useState(start);
  useEffect(() => { setPinned(start); setShown(start); }, [start, buckets.length]);
  const colsRef = useRef<HTMLDivElement>(null);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const { max, step } = niceMax(Math.max(0, ...buckets.map((b) => b.total)));
  const avg = buckets.length ? buckets.reduce((a, b) => a + b.total, 0) / buckets.length : 0;
  const maxRefund = Math.max(0, ...buckets.map((x) => x.refunds));
  const H = 336;
  const b = buckets[Math.min(shown, last)];
  const fill = (v: number) => `${(1 - Math.min(1, v / max)) * 100}%`;
  const nearest = (x: number) => { const box = colsRef.current?.getBoundingClientRect(); if (!box?.width) return shown; return Math.max(0, Math.min(last, Math.floor(((x - box.left) / box.width) * n))); };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const k = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (k < 0 || k > last) return; e.preventDefault(); setPinned(k); setShown(k); btns.current[k]?.focus();
  };
  const every = Math.ceil(n / 12);
  const glide = { duration: 0.55, ease: EXPO };
  const tipY = Math.max(-6, (H * (1 - Math.min(1, (b?.total ?? 0) / max))) - (b?.refunds ? 176 : 132));
  if (!buckets.some((x) => x.total > 0 || x.refunds > 0)) return <div className="faint grid h-[364px] place-items-center text-[13px]">No sales in this period yet.</div>;
  return (
    <div className="relative pb-7">
      <div className="relative" style={{ height: H }}>
        <div className="absolute inset-0 flex flex-col justify-between" aria-hidden="true">
          {[4, 3, 2, 1, 0].map((k, i) => (
            <div key={k} className="relative h-0 pl-12">
              <motion.i className="block origin-left border-t border-dashed border-[var(--line-2)]" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1.1, ease: EXPO, delay: 0.4 + i * 0.06 }} />
              <span className="faint absolute -top-2 left-0 w-10 text-right text-[11px]">{gbpK(step * k)}</span>
            </div>
          ))}
        </div>
        {avg > 0 && (
          <motion.div className="pointer-events-none absolute left-12 right-0 top-0 z-[2] h-0 border-t-[1.5px] border-dashed border-[var(--accent)]" initial={{ opacity: 0, y: H }} animate={{ opacity: 0.9, y: H * (1 - avg / max) }} transition={{ duration: 1, ease: EXPO, delay: 0.9 }} aria-hidden="true">
            <span className="absolute -top-[21px] right-0 rounded-md bg-[var(--accent-soft)] px-[7px] py-px text-[11px] font-semibold text-[var(--accent)]">avg {gbpK(avg)}</span>
          </motion.div>
        )}
        <div ref={colsRef} role="group" aria-label="Sales by period. Use the arrow keys to read each one." className="absolute inset-y-0 left-12 right-0 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') { const i = nearest(e.clientX); if (i !== shown) setShown(i); } }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') setShown(pinned); }}
          onClick={(e) => { const i = nearest(e.clientX); setPinned(i); setShown(i); }}>
          <motion.div className="pointer-events-none absolute inset-y-0 left-0 z-[1] flex justify-center" style={{ width: `calc(100% / ${n})` }} initial={false} animate={{ x: `${shown * 100}%` }} transition={glide} aria-hidden="true">
            <span className="relative h-full w-[min(28px,70%)] overflow-hidden rounded-full">
              <motion.span className="lens absolute inset-0 rounded-full" initial={{ y: '100%' }} animate={{ y: fill(b?.total ?? 0) }} transition={{ duration: 0.6, ease: EXPO }} />
            </span>
          </motion.div>
          {buckets.map((bk, i) => (
            <button key={bk.from} ref={(el) => { btns.current[i] = el; }} type="button" tabIndex={i === pinned ? 0 : -1} aria-label={`${bk.long}: ${gbp(bk.total)} sold, ${bk.orders} orders${bk.refunds ? `, ${gbp(bk.refunds)} refunded` : ''}`}
              onFocus={() => setShown(i)} onBlur={() => setShown(pinned)} onKeyDown={onKey(i)} className="relative flex h-full justify-center rounded-[10px] focus-visible:outline-offset-[-2px]">
              <span className="relative h-full w-[min(28px,70%)] overflow-hidden rounded-full">
                <motion.span className="bar absolute inset-0 rounded-full" initial={{ y: '100%' }} animate={{ y: fill(bk.total) }} transition={{ duration: 1, ease: EXPO, delay: 0.4 + Math.min(i, 40) * 0.025 }} />
              </span>
              {bk.refunds > 0 && <motion.span className="absolute -bottom-[9px] h-[3px] w-[min(18px,50%)] rounded-full bg-[var(--down)]" initial={{ scaleX: 0, opacity: 0 }} animate={{ scaleX: 1, opacity: 0.4 + 0.6 * Math.min(1, bk.refunds / Math.max(1, maxRefund)) }} transition={{ duration: 0.6, ease: EXPO, delay: 0.9 + Math.min(i, 40) * 0.02 }} aria-hidden="true" />}
              {i % every === 0 && <span className={`absolute -bottom-[25px] whitespace-nowrap text-[11px] ${i === shown ? 'font-semibold' : 'faint'}`}>{bk.label}</span>}
            </button>
          ))}
          {b && (
            <motion.div className="pointer-events-none absolute left-0 top-0 z-[3]" style={{ width: `calc(100% / ${n})` }} initial={false} animate={{ x: `${shown * 100}%`, y: tipY }} transition={glide} aria-hidden="true">
              <motion.div className="tip absolute left-1/2 top-0 min-w-[190px] rounded-xl px-3 py-2.5 text-xs" initial={false} animate={{ x: `-${10 + (shown / Math.max(1, last)) * 80}%` }} transition={glide}>
                <p className="mb-[7px] font-semibold">{b.long}</p>
                <dl className="m-0 grid gap-1">
                  {PLATFORM_IDS.filter((p) => b.sales[p]).map((p) => (
                    <div key={p} className="flex items-center justify-between gap-[18px]"><dt className="flex items-center gap-1.5 opacity-75"><i className="h-2 w-2 rounded-full" style={{ background: P[p].color }} />{P[p].label}</dt><dd className="m-0 font-semibold">{gbp(b.sales[p] ?? 0)}</dd></div>
                  ))}
                  <div className="mt-1 flex justify-between gap-[18px] border-t border-current/15 pt-1.5"><dt className="opacity-75">Sold · {b.orders} order{b.orders === 1 ? '' : 's'}</dt><dd className="m-0 font-semibold">{gbp(b.total)}</dd></div>
                  {b.refunds > 0 && <>
                    <div className="flex justify-between gap-[18px]"><dt className="opacity-75">Refunded</dt><dd className="m-0 font-semibold">−{gbp(b.refunds)}</dd></div>
                    <div className="flex justify-between gap-[18px]"><dt className="opacity-75">Net</dt><dd className="m-0 font-semibold">{gbp(b.total - b.refunds)}</dd></div>
                  </>}
                </dl>
              </motion.div>
            </motion.div>
          )}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{b ? `${b.long}: ${gbp(b.total)}` : ''}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ when you sell: weekday x part of day */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PARTS = ['Night · 0–8', 'Morning · 8–12', 'Afternoon · 12–5', 'Evening · 5–12'];
function Heatmap({ heat, rangeKey }: { heat: number[][]; rangeKey: string }) {
  const max = Math.max(0, ...heat.flat());
  const level = (v: number) => (v <= 0 || !max ? 0 : Math.max(1, Math.ceil((v / max) * 4)));
  const [hot, setHot] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const best = heat.flatMap((row, r) => row.map((v, c) => ({ v, r, c }))).sort((a, z) => z.v - a.v)[0];
  return (
    <div ref={box} className="relative">
      <header className="mb-3.5 flex min-h-8 items-center gap-2.5">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold">When you sell <InfoDot text="Sales in this period by weekday and time of day, UK time." /></h2>
        <div className="faint ml-auto flex items-center gap-1 text-[11px]" aria-hidden="true">
          <span className="mx-[3px]">less</span>{[0, 1, 2, 3, 4].map((l) => <i key={l} className="h-3.5 w-3.5 rounded" style={{ background: `var(--heat-${l})` }} />)}<span className="mx-[3px]">more</span>
        </div>
      </header>
      <div className="grid grid-cols-[112px_repeat(7,minmax(0,1fr))] items-center gap-[7px]" role="img" aria-label={best && best.v ? `Best time: ${DAYS[best.c]} ${PARTS[best.r]}, ${gbp(best.v)}.` : 'No sales yet in this period.'} onPointerLeave={() => setHot(null)}>
        <span />
        {DAYS.map((d) => <span key={d} className="faint text-center text-[11px]">{d}</span>)}
        {heat.map((row, r) => (
          <div key={r} className="contents">
            <span className="faint whitespace-nowrap text-[11px]">{PARTS[r]}</span>
            {row.map((v, c) => (
              <span key={c} className="h-8" onPointerEnter={(e) => { const b = box.current?.getBoundingClientRect(), rc = e.currentTarget.getBoundingClientRect(); if (b) setHot({ r, c, x: rc.left - b.left + rc.width / 2, y: rc.top - b.top }); }}>
                <motion.i key={rangeKey} className="block h-full rounded-[10px]" style={{ background: `var(--heat-${level(v)})`, boxShadow: hot?.r === r && hot?.c === c ? '0 0 0 2px var(--bg), 0 0 0 3.5px var(--accent)' : undefined, transition: 'background-color .35s, box-shadow .2s' }}
                  initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.6, ease: CALM, delay: 0.3 + (r * 7 + c) * 0.02 }} />
              </span>
            ))}
          </div>
        ))}
      </div>
      <AnimatePresence>
        {hot && (
          <motion.div className="tip pointer-events-none absolute left-0 top-0 z-[3] grid gap-px whitespace-nowrap rounded-[10px] px-[11px] py-[7px] text-xs" style={{ translateX: '-50%' }}
            initial={{ opacity: 0, x: hot.x, y: hot.y - 52 }} animate={{ opacity: 1, x: hot.x, y: hot.y - 52 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: CALM }} aria-hidden="true">
            <b className="font-semibold">{gbp(heat[hot.r]?.[hot.c] ?? 0)}</b><span className="opacity-70">{DAYS[hot.c]}, {PARTS[hot.r]}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ platform split */
function Donut({ D, P }: { D: Dashboard; P: AppState['platforms'] }) {
  const parts = PLATFORM_IDS.map((p) => ({ p, v: Math.max(0, D.byPlatform[p]?.sales ?? 0), o: D.byPlatform[p]?.orders ?? 0, f: D.byPlatform[p]?.fees ?? 0 }));
  const tot = parts.reduce((a, x) => a + x.v, 0);
  const [focus, setFocus] = useState(-1);
  let acc = 0;
  const segs = parts.map((x) => { const s = { start: acc, len: tot ? (x.v / tot) * 100 : 0 }; acc += s.len; return s; });
  const big = parts.reduce((bi, x, j) => (x.v > (parts[bi]?.v ?? 0) ? j : bi), 0);
  const k = focus < 0 ? big : focus, cur = parts[k];
  const GAP = parts.filter((x) => x.v > 0).length > 1 ? 1.4 : 0;
  return (
    <>
      <header className="mb-3.5 flex min-h-8 items-center"><h2 className="flex items-center gap-1.5 text-[15px] font-semibold">By platform <InfoDot text="Sales, orders and fees per platform in this period." /></h2></header>
      <div className="grid grid-cols-[minmax(0,1fr)_160px] items-center gap-[18px]">
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {parts.map((x, i) => {
            const c = D.connections[x.p], on = c.configured || c.imported > 0 || x.v > 0;
            return (
              <li key={x.p}>
                <button type="button" aria-pressed={focus === i} onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)} onFocus={() => setFocus(i)} onBlur={() => setFocus(-1)}
                  className={`-ml-2 grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-[9px] rounded-[10px] px-2 py-1.5 text-left transition-[background-color,opacity] duration-200 hover:bg-[var(--well)] ${focus >= 0 && focus !== i ? 'opacity-40' : ''}`}>
                  <i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: on ? P[x.p].color : 'var(--line-2)' }} />
                  <span className={`text-[13px] ${on ? '' : 'faint'}`}>{P[x.p].label}</span>
                  <b className="text-[13px] font-semibold">{on ? gbp(x.v) : '—'}</b>
                  <small className="faint col-start-2 col-end-4 text-[11.5px]">{on ? `${x.o} orders · ${gbp(x.f)} fees` : 'not connected'}</small>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="relative aspect-square w-[160px]">
          <svg viewBox="0 0 160 160" className="block h-full w-full overflow-visible" role="img" aria-label="Share of sales by platform">
            <circle cx="80" cy="80" r="62" fill="none" stroke="var(--well)" strokeWidth={18} />
            {segs.map((s, i) => s.len > 0 && (
              <motion.circle key={parts[i]!.p} cx="80" cy="80" r="62" fill="none" strokeWidth={18} stroke={P[parts[i]!.p].color} onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)}
                initial={{ pathLength: 0, rotate: -90 }} animate={{ pathLength: Math.max(0, s.len - GAP) / 100, rotate: -90 + (s.start + GAP / 2) * 3.6, opacity: focus < 0 || focus === i ? 1 : 0.3, scale: focus === i ? 1.05 : 1 }}
                transition={{ pathLength: { duration: 1.1, ease: IN_OUT, delay: 0.5 + i * 0.15 }, rotate: { duration: 1.1, ease: IN_OUT, delay: 0.5 + i * 0.15 }, default: { duration: 0.45, ease: CALM } }} style={{ originX: '50%', originY: '50%' }} />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
            <b className="text-[24px] font-semibold leading-[1.1] tracking-[-0.03em]"><Count value={tot && cur ? (cur.v / tot) * 100 : 0} format={pctTxt} duration={0.6} /></b>
            <small className="faint text-xs">{tot ? P[cur?.p ?? 'shopify'].label : 'no sales'}</small>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ where the money goes: a bridge from what buyers paid to profit */
function MoneyBridge({ T }: { T: Dashboard['total'] }) {
  const steps = [
    { k: 'Buyers paid', v: T.gross, kind: 'total' as const },
    { k: 'Refunds', v: -T.refunds, kind: 'step' as const },
    { k: 'Fees', v: -T.fees, kind: 'step' as const },
    { k: 'Your postage', v: -T.postage, kind: 'step' as const },
    { k: 'Cost of goods', v: -T.cogs, kind: 'step' as const },
  ];
  let level = 0;
  const rows = steps.map((x) => { const from = x.kind === 'total' ? 0 : level, to = x.kind === 'total' ? x.v : level + x.v; level = to; return { ...x, from, to }; });
  rows.push({ k: 'Profit', v: level, kind: 'total', from: 0, to: level });
  const lo = Math.min(0, ...rows.map((r) => Math.min(r.from, r.to))), hi = Math.max(1, ...rows.map((r) => Math.max(r.from, r.to)));
  const pos = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="grid gap-[7px]" role="table" aria-label="From what buyers paid to profit">
      {rows.map((r, i) => {
        const left = pos(Math.min(r.from, r.to)), width = Math.max(0.6, Math.abs(pos(r.to) - pos(r.from)));
        const down = r.kind === 'step', last = i === rows.length - 1;
        const color = last ? (r.v < 0 ? 'var(--down)' : 'var(--accent)') : r.k === 'Refunds' ? 'color-mix(in srgb, var(--down) 75%, transparent)' : down ? 'color-mix(in srgb, var(--ink) 30%, transparent)' : 'var(--ink)';
        if (down && r.v === 0 && r.k === 'Refunds') return null;
        return (
          <div key={r.k} role="row" className={`grid grid-cols-[96px_minmax(0,1fr)_76px] items-center gap-3 text-[12.5px] ${last ? 'mt-1 border-t border-dashed border-[var(--line-2)] pt-2.5 font-semibold' : ''}`}>
            <span role="rowheader" className={last ? '' : 'muted'}>{r.k}</span>
            <span role="cell" className="well relative h-[9px] overflow-hidden rounded-full" aria-hidden="true">
              <motion.i className="absolute inset-y-0 rounded-full" style={{ left: `${left}%`, width: `${width}%`, background: color, originX: down ? 1 : 0 }}
                initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.9, ease: EXPO, delay: 0.5 + i * 0.12 }} />
            </span>
            <span role="cell" className={`text-right ${last && r.v < 0 ? 'text-[var(--down)]' : ''}`}>{down ? (r.v ? `−${gbp(-r.v)}` : '—') : gbp(r.v)}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ refunds and returns */
const KIND: Record<string, { icon: typeof Sparkles; color: string; label: string }> = {
  sale: { icon: Sparkles, color: 'var(--accent)', label: 'Sale' },
  refund: { icon: Undo2, color: 'var(--down)', label: 'Refund' },
  return: { icon: PackageOpen, color: 'var(--warn)', label: 'Return' },
  cancel: { icon: Ban, color: 'var(--faint)', label: 'Cancelled' },
};
export function FeedIcon({ kind = 'sale', platformColor }: { kind?: string; platformColor?: string }) {
  const k = KIND[kind] ?? KIND.sale!;
  const Icon = k.icon;
  return (
    <span className="relative grid h-8 w-8 flex-none place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${k.color} 14%, transparent)`, color: k.color }} aria-label={k.label}>
      <Icon size={14} strokeWidth={2.2} aria-hidden="true" />
      {platformColor && <i className="absolute -bottom-px -right-px h-2.5 w-2.5 rounded-full shadow-[0_0_0_2px_var(--surface)]" style={{ background: platformColor }} aria-hidden="true" />}
    </span>
  );
}
function RefundsCard({ D, go }: { D: Dashboard; go: (v: 'orders') => void }) {
  const T = D.total;
  const rate = T.gross > 0 ? (T.refunds / T.gross) * 100 : 0;
  const recent = D.byDay.slice(-21).map((d) => d.refunds || 0);
  const max = Math.max(1, ...recent);
  const list = D.recentRefunds ?? [];
  const P = useApp().app?.platforms;
  return (
    <>
      <header className="mb-3 flex min-h-8 items-center gap-2"><h2 className="flex items-center gap-1.5 text-[15px] font-semibold">Refunds and returns <InfoDot text="Refunds are counted on the day they are made, so a refund today lowers today's figures. Items that come back are added back to your cost of goods." /></h2>
        <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => go('orders')}>See orders <ArrowRight size={13} aria-hidden="true" /></button></header>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="grid gap-1">
          <p className="text-[27px] font-semibold leading-[1.1] tracking-[-0.025em]">{T.refunds ? '−' : ''}<Count value={T.refunds} format={gbp} delay={0.4} /></p>
          <p className="faint text-[12.5px]">{T.refundCount ? `${T.refundCount} refund${T.refundCount === 1 ? '' : 's'} · ${rate.toFixed(1)}% of what buyers paid` : 'No refunds in this period'}</p>
        </div>
        <span className="flex h-[38px] items-end gap-[3px]" aria-hidden="true">
          {recent.map((v, i) => <motion.i key={i} className="block w-[5px] rounded-[2px]" style={{ background: v ? 'var(--down)' : 'var(--well)', height: `${v ? Math.max(14, (v / max) * 100) : 14}%`, originY: 1 }} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.6, ease: EXPO, delay: 0.4 + i * 0.025 }} />)}
        </span>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-[12.5px]">
        {[['Units back', num(T.returnedUnits)], ['Open returns', num(T.openReturns)], ['Refund rate', `${rate.toFixed(1)}%`]].map(([k, v]) => (
          <div key={k} className="well grid gap-0.5 rounded-[14px] px-3 py-2.5"><dt className="faint">{k}</dt><dd className="m-0 text-[15px] font-semibold">{v}</dd></div>
        ))}
      </dl>
      <p className="faint mb-1 mt-4 text-[12px] font-semibold">Latest in this period</p>
      {list.length ? (
        <ul className="m-0 grid list-none p-0">
          {list.slice(0, 5).map((f, i) => (
            <motion.li key={f.key + f.at} className="flex items-center gap-3 border-t border-[var(--line)] py-2 first:border-t-0" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.45, ease: CALM, delay: 0.5 + i * 0.05 }}>
              <FeedIcon kind="refund" platformColor={P?.[f.platform]?.color} />
              <span className="min-w-0 flex-1"><b className="block truncate text-[13px] font-semibold">{f.title}</b><small className="faint block truncate text-[12px]">{f.full ? 'Full refund' : 'Part refund'}{f.kind === 'return' ? ', item returned' : ''} · {f.number}</small></span>
              <span className="text-right"><b className="block text-[13px] font-semibold text-[var(--down)]">−{gbp(f.amount)}</b><small className="faint block whitespace-nowrap text-[11.5px]">{ago(f.at)}</small></span>
            </motion.li>
          ))}
        </ul>
      ) : <p className="faint py-6 text-center text-[13px]">No refunds in this period.</p>}
    </>
  );
}

/* ------------------------------------------------------------------ the page */
export function Overview() {
  const { app, dash: D, go, range, newKeys } = useApp();
  const buckets = useMemo(() => (D ? bucketise(D.byDay) : []), [D]);
  if (!app || !D) return null;
  const P = app.platforms, T = D.total, prev = D.previous;
  const anyConnected = PLATFORM_IDS.some((p) => D.connections[p].configured || D.connections[p].imported > 0);
  const recent = buckets.slice(-3).map((b) => b.total - b.refunds);
  const profitByDay = D.byDay.slice(-14).map((d) => d.profit);
  const ordersByDay = D.byDay.slice(-10).map((d) => d.orders);
  const margin = T.sales > 0 ? (T.profit / T.sales) * 100 : 0;
  const noPostage = !PLATFORM_IDS.some((p) => (app.settings.postage?.[p] ?? '') !== '');
  const whatnotEst = (D.byPlatform.whatnot?.orders ?? 0) > 0;
  const tiktokEst = D.connections.tiktok.imported > 0 && (D.byPlatform.tiktok?.orders ?? 0) > 0;
  const unit = D.byDay.length > 190 ? 'months' : D.byDay.length > 45 ? 'weeks' : 'days';
  return (
    <div className="flex flex-col gap-4">
      {!anyConnected && (
        <Land className="glass flex flex-wrap items-center gap-4 px-5 py-4" label="Get started">
          <span className="grid gap-0.5"><b className="text-[15px]">Nothing connected yet</b><small className="muted text-[13px]">Connect Shopify, eBay or Whatnot, or import a TikTok Shop export, and your sales appear here.</small></span>
          <button type="button" className="btn btn-ink ml-auto" onClick={() => go('connections')}>Open connections <ArrowRight size={15} aria-hidden="true" /></button>
        </Land>
      )}
      <section aria-label="Key figures" className="grid grid-cols-4 gap-4 max-[1180px]:grid-cols-2">
        <Tile i={0} lead label="Net sales" tip="What buyers paid for orders placed in this period (including postage they paid), less every refund made in this period." value={T.sales} format={gbp} d={delta(T.sales, prev?.sales)}
          foot={T.refunds ? <>{gbp(T.gross)} paid · <span className="text-[var(--down)]">−{gbp(T.refunds)}</span> refunded</> : T.orders ? `${gbp(Math.round(T.gross / T.orders))} average order` : 'No orders yet'} onFoot={() => go('orders')}>
          <MiniBars values={recent.length ? recent : [0, 0, 0]} delay={0.45} />
        </Tile>
        <Tile i={1} label="Profit" tip="Net sales minus platform fees, your postage and your item costs. Items that come back on a refund are added back." value={T.profit} format={gbp} d={delta(T.profit, prev?.profit)} foot={T.missingCost ? `${T.missingCost} units have no cost yet` : 'Every unit has a cost'} onFoot={T.missingCost ? () => go('products') : undefined}>
          <Spark values={profitByDay} delay={0.45} />
        </Tile>
        <Tile i={2} label="Orders" tip="Orders placed in this period that were paid and not cancelled, whether refunded later or not." value={T.orders} format={num} d={delta(T.orders, prev?.orders)} foot={T.returnedUnits ? `${num(T.units)} units sold · ${num(T.returnedUnits)} back` : `${num(T.units)} units sold`} onFoot={() => go('orders')}>
          <Equaliser values={ordersByDay.length ? ordersByDay : [0]} delay={0.45} />
        </Tile>
        <Tile i={3} label="Fees" tip="Platform and payment fees on orders placed in this period. Platforms keep most fees when you refund." value={T.fees} format={gbp} d={delta(T.fees, prev?.fees)} invertDelta foot={T.gross ? `${((T.fees / T.gross) * 100).toFixed(1)}% of what buyers paid` : '—'}>
          <MiniRing share={T.gross ? T.fees / T.gross : 0} delay={0.45} />
        </Tile>
      </section>

      <div className="grid grid-cols-12 gap-4">
        <Land i={1} className="glass col-span-4 flex flex-col p-5 max-[1180px]:col-span-12" label="Margin">
          <header className="mb-2 flex min-h-8 items-center"><h2 className="flex items-center gap-1.5 text-[15px] font-semibold">Profit margin <InfoDot text="Profit as a share of net sales in this period, and how each cost takes its part." /></h2></header>
          <Gauge value={T.sales > 0 ? margin : 0} label={T.sales > 0 ? 'of every pound you keep' : 'no net sales yet'} />
          <div className="mt-5"><MoneyBridge T={T} /></div>
          {(T.missingCost > 0 || noPostage || T.feesPending > 0 || whatnotEst || tiktokEst) && (
            <ul className="mt-4 grid list-none gap-1.5 p-0 text-[12.5px]">
              {T.missingCost > 0 && <li className="flex items-center gap-2"><i className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--warn)]" /><span className="muted flex-1">{T.missingCost} units sold have no cost, so profit reads high.</span><button type="button" className="btn btn-sm" onClick={() => go('products')}>Add costs</button></li>}
              {noPostage && <li className="flex items-center gap-2"><i className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--accent)]" /><span className="muted flex-1">Add what postage costs you per order.</span><button type="button" className="btn btn-sm" onClick={() => go('settings')}>Set postage</button></li>}
              {T.feesPending > 0 && <li className="flex items-center gap-2"><i className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--warn)]" /><span className="muted">{T.feesPending} TikTok orders are not settled yet, so their fees are not counted.</span></li>}
              {(whatnotEst || tiktokEst) && <li className="flex items-center gap-2"><i className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--accent)]" /><span className="muted">{[whatnotEst && 'Whatnot', tiktokEst && 'TikTok'].filter(Boolean).join(' and ')} fees are estimated from your fee rates.</span></li>}
            </ul>
          )}
        </Land>
        <Land i={2} className="glass col-span-8 p-5 max-[1180px]:col-span-12" label="Sales over time">
          <header className="mb-3.5 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-1.5 text-[15px] font-semibold">Sales over time <InfoDot text="What buyers paid each period. A red mark under a period means refunds were made then. Hover or use the arrow keys to read each one." /></h2>
            <span className="faint text-[12.5px]">{gbp(T.gross)} paid across {buckets.length} {unit}</span>
            {T.refunds > 0 && <span className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-[var(--muted)]"><i className="h-[3px] w-3 rounded-full bg-[var(--down)]" aria-hidden="true" />refunds</span>}
          </header>
          <SalesChart buckets={buckets} P={P} />
        </Land>

        <Land i={3} className="glass col-span-7 p-5 max-[1180px]:col-span-12" label="When you sell"><Heatmap heat={D.heat} rangeKey={range} /></Land>
        <Land i={4} className="glass col-span-5 p-5 max-[1180px]:col-span-12" label="By platform"><Donut D={D} P={P} /></Land>

        <Land i={5} className="glass col-span-7 overflow-hidden max-[1180px]:col-span-12" label="Top products">
          <header className="flex items-center gap-2 px-5 pb-3 pt-5"><h2 className="text-[15px] font-semibold">Top products</h2><span className="faint text-[12.5px]">by revenue kept</span></header>
          {D.topProducts.length ? (
            <table className="w-full border-collapse text-[13.5px]">
              <thead><tr className="faint text-left text-xs"><th className="py-2 pl-5 pr-3 font-semibold">Product</th><th className="px-3 py-2 font-semibold">Sold on</th><th className="px-3 py-2 text-right font-semibold">Units</th><th className="py-2 pl-3 pr-5 text-right font-semibold">Revenue</th></tr></thead>
              <tbody>
                {D.topProducts.slice(0, 7).map((t, i) => (
                  <motion.tr key={t.key} className="row border-t border-[var(--line)]" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: CALM, delay: 0.35 + i * 0.04 }}>
                    <td className="max-w-0 py-2.5 pl-5 pr-3"><b className="block truncate font-semibold">{t.name}</b>{t.sku && <small className="faint font-mono text-[11.5px]">{t.sku}</small>}</td>
                    <td className="px-3 py-2.5"><span className="flex gap-1">{t.platforms.map((p) => <i key={p} title={P[p].label} className="h-2.5 w-2.5 rounded-full" style={{ background: P[p].color }} />)}</span></td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">{t.units}{t.returned ? <small className="ml-1.5 text-[11.5px] text-[var(--down)]" title={`${t.returned} refunded`}>−{t.returned}</small> : null}</td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-semibold">{gbp(t.revenue)}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          ) : <p className="faint px-5 pb-6 text-[13px]">No sales in this period.</p>}
        </Land>
        <Land i={6} className="glass col-span-5 flex flex-col p-5 max-[1180px]:col-span-12" label="Refunds and returns"><RefundsCard D={D} go={go} /></Land>

        <Land i={7} className="glass col-span-12 flex flex-col p-5" label="Live activity">
          <header className="mb-2 flex items-center gap-2"><h2 className="text-[15px] font-semibold">Live activity</h2><span className="faint text-[12.5px]">sales, refunds, returns and cancellations, checked every minute</span></header>
          <ul className="scroll m-0 grid max-h-[300px] list-none grid-cols-2 gap-x-8 overflow-y-auto p-0 max-[1180px]:grid-cols-1">
            {D.feed.slice(0, 12).map((f) => (
              <motion.li key={f.key + f.t} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 border-t border-[var(--line)] py-2.5"
                initial={newKeys.has(f.key) ? { backgroundColor: 'var(--accent-soft)' } : false} animate={{ backgroundColor: 'rgba(0,0,0,0)' }} transition={{ duration: 3 }}>
                <FeedIcon kind={f.kind} platformColor={P[f.platform]?.color} />
                <span className="min-w-0"><b className="block text-[14px]">{f.kind && f.kind !== 'sale' ? f.title.split(' · ')[0] : gbp(f.total)}{f.kind === 'refund' ? <span className="ml-1.5 text-[var(--down)]">−{gbp(f.total)}</span> : null}</b><small className="faint block truncate text-[12px]">{f.body}</small></span>
                <small className="faint text-right text-[12px]">{ago(f.t)}<br />{P[f.platform]?.label}</small>
              </motion.li>
            ))}
            {!D.feed.length && <li className="faint col-span-2 py-8 text-center text-[13px]">New sales and refunds appear here within a minute, with a chime and a notification.</li>}
          </ul>
        </Land>
      </div>
      <p className="faint px-1 text-[12px]">All figures in pounds, UK time. Sales count on the day the order was placed; refunds on the day they were made.</p>
    </div>
  );
}
