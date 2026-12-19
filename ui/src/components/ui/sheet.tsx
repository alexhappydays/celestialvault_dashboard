import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { EXPO } from '@/lib/utils';

/** A side sheet that floats inside the window, like a drawer card. Esc and the backdrop close it. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => closeRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); back?.focus?.(); };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70]">
          <motion.div className="absolute inset-0 bg-black/45 backdrop-blur-[4px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}
            className="float absolute bottom-3 right-3 top-3 flex w-[min(480px,calc(100vw-24px))] flex-col overflow-hidden rounded-[26px] text-[var(--ink)]"
            initial={{ x: '105%' }} animate={{ x: 0 }} exit={{ x: '105%' }} transition={{ duration: 0.55, ease: EXPO }}>
            <div className="flex items-center gap-2.5 border-b border-[var(--line)] px-[22px] py-5">
              <h2 className="min-w-0 truncate text-[21px] font-bold tracking-[-0.02em]">{title}</h2>
              <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="muted ml-auto grid h-9 w-9 flex-none place-items-center rounded-full hover:bg-[var(--well)] hover:text-[var(--ink)]"><X size={18} aria-hidden="true" /></button>
            </div>
            <div className="scroll grid flex-1 grid-cols-[minmax(0,1fr)] content-start gap-[18px] overflow-y-auto overflow-x-hidden p-[22px]">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-[22px] py-3.5">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
