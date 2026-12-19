import { motion } from 'motion/react';
import { CALM } from '@/lib/utils';

export function Switch({ on, onChange, label, disabled = false }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-7 w-12 flex-none items-center rounded-full p-[3px] transition-colors duration-300 disabled:opacity-50 ${on ? 'bg-[var(--pill)]' : 'bg-[var(--line-2)]'}`}>
      <motion.span aria-hidden="true" className={`block h-[22px] w-[22px] rounded-full shadow-[0_1px_3px_rgb(0_0_0/20%)] ${on ? 'bg-[var(--on-pill)]' : 'bg-[var(--ink)]'}`} initial={false} animate={{ x: on ? 20 : 0 }} transition={{ duration: 0.4, ease: CALM }} />
    </button>
  );
}
