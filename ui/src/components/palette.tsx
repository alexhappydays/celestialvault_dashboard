import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarRange, Download, LayoutGrid, Moon, Package, Plug, ReceiptText, RefreshCw, Search, Settings, Sun, type LucideProps } from 'lucide-react';
import { useApp, type View } from '@/lib/store';
import type { RangeName } from '@/lib/api';
import { num } from '@/lib/format';
import { CALM, EXPO } from '@/lib/utils';

interface Cmd { id: string; label: string; hint?: string; keys?: string; icon: ComponentType<LucideProps>; run: () => void | Promise<void>; group: string }
const RANGE_LABEL: Record<RangeName, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', mtd: 'This month', ytd: 'This year', all: 'All time' };

/** Ctrl+K: every screen, every range and the common actions, plus order search, from the keyboard. */
export function Palette() {
  const { palette, setPalette, go, setRange, range, theme, setTheme, syncNow, setOrderQuery, call, toast, dash } = useApp();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = () => setPalette(false);
  useEffect(() => {
    if (!palette) return;
    const back = document.activeElement as HTMLElement | null;      // focus goes back where it was on close
    setQ(''); setAt(0);
    const t = setTimeout(() => input.current?.focus(), 30);
    return () => { clearTimeout(t); back?.focus?.(); };
  }, [palette]);

  const cmds = useMemo<Cmd[]>(() => {
    const view = (id: View, label: string, icon: Cmd['icon'], keys: string): Cmd => ({ id: `go-${id}`, label, icon, keys, group: 'Go to', run: () => go(id) });
    return [
      view('overview', 'Overview', LayoutGrid, '1'), view('orders', 'Orders', ReceiptText, '2'), view('products', 'Products', Package, '3'), view('connections', 'Connections', Plug, '4'), view('settings', 'Settings', Settings, ','),
      ...(Object.keys(RANGE_LABEL) as RangeName[]).map((r) => ({ id: `range-${r}`, label: RANGE_LABEL[r], hint: r === range ? 'showing' : undefined, icon: CalendarRange, group: 'Date range', run: () => setRange(r) })),
      { id: 'sync', label: 'Sync every platform now', icon: RefreshCw, keys: 'R', group: 'Actions', run: () => syncNow() },
      { id: 'theme', label: theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme', icon: theme === 'dark' ? Sun : Moon, keys: 'T', group: 'Actions', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
      { id: 'export', label: 'Export orders in this range as CSV', icon: Download, group: 'Actions', run: async () => { try { const r = await call<{ ok: boolean; rows?: number; file?: string }>('orders:export', { from: dash?.range.from ?? 0 }); if (r.ok) toast(`Exported ${num(r.rows ?? 0)} orders to ${r.file}`); } catch { /* shown */ } } },
    ];
  }, [go, setRange, range, theme, setTheme, syncNow, call, toast, dash?.range.from]);

  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => {
    const hits = needle ? cmds.filter((c) => `${c.group} ${c.label}`.toLowerCase().includes(needle)) : cmds;
    return needle ? [{ id: 'search', label: `Search orders for “${q.trim()}”`, icon: Search, group: 'Orders', keys: '↵', run: () => { setOrderQuery(q.trim()); go('orders'); } } as Cmd, ...hits] : hits;
  }, [cmds, needle, q, setOrderQuery, go]);
  useEffect(() => { setAt((i) => Math.min(i, Math.max(0, shown.length - 1))); }, [shown.length]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const run = (c: Cmd | undefined) => { if (!c) return; close(); Promise.resolve(c.run()).catch(() => {}); };
  let lastGroup = '';
  return (
    <AnimatePresence>
      {palette && (
        <div className="fixed inset-0 z-[80] grid justify-items-center pt-[14vh]" onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); close(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => (i + 1) % Math.max(1, shown.length)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => (i - 1 + shown.length) % Math.max(1, shown.length)); }
          else if (e.key === 'Enter') { e.preventDefault(); run(shown[at]); }
        }}>
          <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-[6px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={close} />
          <motion.div role="dialog" aria-modal="true" aria-label="Command menu" className="float relative w-[min(620px,calc(100vw-40px))] self-start overflow-hidden rounded-[24px] text-[var(--ink)]"
            initial={{ opacity: 0, y: -12, scale: 0.97, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -6, scale: 0.98, filter: 'blur(4px)', transition: { duration: 0.15 } }} transition={{ duration: 0.4, ease: CALM }}>
            <div className="flex items-center gap-3 border-b border-[var(--line)] px-5">
              <Search size={17} className="faint flex-none" aria-hidden="true" />
              <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Jump to, change the range, or search orders…" aria-label="Command or order search"
                aria-activedescendant={shown[at] ? `cmd-${shown[at]!.id}` : undefined} aria-controls="cmd-list" role="combobox" aria-expanded="true"
                className="h-[58px] flex-1 bg-transparent text-[15.5px] font-medium outline-none placeholder:text-[var(--faint)] focus-visible:outline-none" />
              <kbd className="key">Esc</kbd>
            </div>
            <ul ref={list} id="cmd-list" role="listbox" className="scroll m-0 max-h-[min(420px,56vh)] list-none overflow-y-auto p-2">
              {shown.map((c, i) => {
                const head = c.group !== lastGroup ? c.group : null; lastGroup = c.group;
                const on = i === at;
                return (
                  <li key={c.id} role="presentation">
                    {head && <p className="faint px-3 pb-1 pt-2.5 text-[11.5px] font-semibold">{head}</p>}
                    <button type="button" id={`cmd-${c.id}`} role="option" aria-selected={on} data-i={i} onPointerMove={() => setAt(i)} onClick={() => run(c)}
                      className="relative flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-semibold">
                      {on && <motion.span layoutId="cmd-on" className="absolute inset-0 rounded-[14px] bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--line-2)]" transition={{ duration: 0.3, ease: EXPO }} aria-hidden="true" />}
                      <span className={`relative grid h-8 w-8 flex-none place-items-center rounded-[10px] transition-colors ${on ? 'bg-[var(--pill)] text-[var(--on-pill)]' : 'well muted'}`}><c.icon size={15} aria-hidden="true" /></span>
                      <span className="relative flex-1 truncate">{c.label}</span>
                      {c.hint && <span className="faint relative text-[12px]">{c.hint}</span>}
                      {c.keys && <kbd className="key relative">{c.keys}</kbd>}
                    </button>
                  </li>
                );
              })}
              {!shown.length && <li className="faint px-3 py-8 text-center text-[13px]">Nothing matches.</li>}
            </ul>
            <div className="faint flex items-center gap-4 border-t border-[var(--line)] px-5 py-2.5 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5"><kbd className="key">↑</kbd><kbd className="key">↓</kbd>move</span>
              <span className="inline-flex items-center gap-1.5"><kbd className="key">↵</kbd>run</span>
              <span className="ml-auto">Shortcuts work anywhere outside a text box</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
