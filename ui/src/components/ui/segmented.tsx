import { motion } from 'motion/react';
import type { KeyboardEvent } from 'react';
import { EXPO } from '@/lib/utils';

/** Equal-column segmented control; the pill only moves on x. */
export function Segmented<T extends string>({ items, value, onChange, label, small = false, counts }: {
  items: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; small?: boolean; counts?: Partial<Record<T, number>>;
}) {
  const i = Math.max(0, items.findIndex((x) => x.id === value));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const n = (i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length;
    const next = items[n]; if (!next) return;
    onChange(next.id);
    (e.currentTarget.querySelectorAll('button')[n] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <div role="group" aria-label={label} onKeyDown={onKey} className="well relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px]">
      <span className="pointer-events-none absolute inset-y-[3px] left-[3px]" style={{ width: `calc((100% - 6px) / ${items.length})` }} aria-hidden="true">
        <motion.span className="block h-full rounded-full bg-[var(--glass-3)] shadow-[0_2px_8px_rgb(0_0_0/12%)]" initial={false} animate={{ x: `${i * 100}%` }} transition={{ duration: 0.5, ease: EXPO }} />
      </span>
      {items.map((it) => {
        const on = it.id === value, n = counts?.[it.id];
        return (
          <button key={it.id} type="button" aria-pressed={on} onClick={() => onChange(it.id)}
            className={`relative z-[1] inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors ${small ? 'h-7 px-[11px] text-xs' : 'h-8 px-3.5 text-[12.5px]'} ${on ? '' : 'muted hover:text-[var(--ink)]'}`}>
            {it.label}
            {n !== undefined && <span className={`min-w-5 rounded-full px-1.5 text-center text-[11px] leading-[18px] ${on ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'well faint'}`}>{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
