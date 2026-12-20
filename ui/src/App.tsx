import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Command, Moon, Plug, RefreshCw, Settings as Cog, Sun, Check, TriangleAlert, Sparkles, Undo2 } from 'lucide-react';
import { useApp, type View } from '@/lib/store';
import { PLATFORM_IDS, type RangeName } from '@/lib/api';
import { ago, gbp } from '@/lib/format';
import { EXPO, CALM } from '@/lib/utils';
import { PillTabs } from '@/components/ui/pill-tabs';
import { RiseTitle } from '@/components/ui/rise-title';
import { Segmented } from '@/components/ui/segmented';
import { VaultMark } from '@/components/vault-mark';
import { Overview, FeedIcon } from '@/views/Overview';
import { Palette } from '@/components/palette';
import { Orders } from '@/views/Orders';
import { Products } from '@/views/Products';
import { Connections } from '@/views/Connections';
import { SettingsView } from '@/views/Settings';

const TITLES: Record<View, string> = { overview: 'Overview', orders: 'Orders', products: 'Products', connections: 'Connections', settings: 'Settings' };
const TABS: View[] = ['overview', 'orders', 'products', 'connections'];
export const RANGES: { id: RangeName; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }, { id: 'mtd', label: 'Month' }, { id: 'ytd', label: 'Year' }, { id: 'all', label: 'All' },
];

export function App() {
  const { app, dash, view, go, theme, setTheme, syncing, syncNow, toasts, range, setRange, dataTick, unread, markSeen, palette, setPalette } = useApp();
  const [bell, setBell] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); setBell(false); }, [view]);
  useEffect(() => { if (bell) markSeen(); }, [bell, markSeen, dash?.feed.length]);
  /* Keyboard: Ctrl/Cmd+K opens the command menu anywhere; single keys work outside text boxes. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(!palette); return; }
      const t = e.target as HTMLElement;
      if (palette || e.ctrlKey || e.metaKey || e.altKey || t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const views: Record<string, View> = { '1': 'overview', '2': 'orders', '3': 'products', '4': 'connections', ',': 'settings' };
      if (views[e.key]) { e.preventDefault(); go(views[e.key]!); }
      else if (e.key === '/') { e.preventDefault(); go('orders'); setTimeout(() => document.querySelector<HTMLInputElement>('[data-search]')?.focus(), 60); }
      else if (e.key.toLowerCase() === 'r' && !syncing) { e.preventDefault(); syncNow(); }
      else if (e.key.toLowerCase() === 't') { e.preventDefault(); setTheme(theme === 'dark' ? 'light' : 'dark'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [palette, setPalette, go, syncing, syncNow, theme, setTheme]);
  useEffect(() => {
    if (!bell) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setBell(false); };
    const onDown = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('[data-bell]')) setBell(false); };
    window.addEventListener('keydown', onKey); window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [bell]);
  if (!app) return <div className="mesh pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true"><i /><i /><i /></div>;
  const conns = app.connections;
  const live = PLATFORM_IDS.filter((p) => conns[p].configured || conns[p].imported);
  const lastSync = Math.max(0, ...PLATFORM_IDS.map((p) => conns[p].lastSync || 0)) || null;
  const errors = PLATFORM_IDS.filter((p) => conns[p].error);
  void dataTick;
  const dock = [
    { id: 'palette', label: 'Command menu', keys: 'Ctrl K', icon: Command, onClick: () => setPalette(true) },
    { id: 'sync', label: syncing ? 'Syncing…' : 'Sync now', keys: 'R', icon: RefreshCw, onClick: () => { if (!syncing) syncNow(); }, spin: syncing },
    { id: 'bell', label: unread ? `Live activity · ${unread} new` : 'Live activity', icon: Bell, onClick: () => setBell((b) => !b), expanded: bell },
    { id: 'theme', label: theme === 'dark' ? 'Light theme' : 'Dark theme', keys: 'T', icon: theme === 'dark' ? Sun : Moon, onClick: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { id: 'connections', label: 'Connections', keys: '4', icon: Plug, onClick: () => go('connections'), current: view === 'connections' },
    { id: 'settings', label: 'Settings', keys: ',', icon: Cog, onClick: () => go('settings'), current: view === 'settings' },
  ];
  return (
    <div className="relative isolate flex h-full w-full overflow-hidden">
      <div className="mesh pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden="true"><i /><i /><i /></div>

      {/* the dock: Corbel's dark pill at the left edge */}
      <div className="absolute bottom-0 left-5 top-0 z-40 flex items-center">
        <motion.nav aria-label="Tools" data-bell="" className="relative flex flex-col gap-1 rounded-full bg-[var(--dock)] p-2 shadow-[0_20px_40px_-18px_rgb(0_0_0/55%)] backdrop-blur-[18px] [[data-theme=dark]_&]:shadow-[inset_0_0_0_1px_var(--line),0_20px_40px_-18px_rgb(0_0_0/60%)]"
          initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.7, ease: EXPO, delay: 0.1 }}>
          {dock.map((b) => (
            <div key={b.id} className="contents">
              {(b.id === 'connections' || b.id === 'sync') && <span className="mx-2.5 my-1 h-px bg-white/15" aria-hidden="true" />}
              <button type="button" onClick={b.onClick} aria-label={b.label} aria-current={b.current ? 'page' : undefined} aria-expanded={b.id === 'bell' ? b.expanded : undefined} className="dock-btn">
                <motion.span key={b.id === 'theme' ? theme : b.id} className="inline-flex" initial={b.id === 'theme' ? { opacity: 0, scale: 0.8, rotate: -40 } : false} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ duration: 0.45, ease: CALM }}>
                  <b.icon size={18} aria-hidden="true" className={b.spin ? 'spin' : ''} />
                </motion.span>
                <AnimatePresence>{b.id === 'bell' && unread > 0 && <motion.span key="n" className="absolute right-[5px] top-[5px] grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold leading-none text-[#1d1612] shadow-[0_0_0_2px_var(--bg)]" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ duration: 0.35, ease: CALM }} aria-hidden="true">{unread > 9 ? '9+' : unread}</motion.span>}</AnimatePresence>
                <span className="tipr">{b.label}{'keys' in b && b.keys ? <kbd>{b.keys}</kbd> : null}</span>
              </button>
            </div>
          ))}
          <AnimatePresence>
            {bell && (
              <div className="absolute left-[calc(100%+14px)] top-1/2 w-[360px] -translate-y-1/2">
                <motion.div role="dialog" aria-label="Live activity" className="float overflow-hidden rounded-[22px] text-[var(--ink)]" initial={{ opacity: 0, scale: 0.95, x: -8 }} animate={{ opacity: 1, scale: 1, x: 0 }} exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.15 } }} transition={{ duration: 0.35, ease: CALM }}>
                  <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3.5"><b className="text-sm font-bold">Live activity</b><small className="faint text-xs">{lastSync ? `checked ${ago(lastSync)}` : 'nothing connected'}</small></div>
                  <ul className="scroll m-0 max-h-[380px] list-none overflow-y-auto p-0">
                    {(dash?.feed ?? []).slice(0, 12).map((f) => (
                      <li key={f.key + f.t} className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3 last:border-b-0">
                        <FeedIcon kind={f.kind} platformColor={app.platforms[f.platform]?.color} />
                        <span className="min-w-0 flex-1"><b className="block text-[13.5px]">{f.kind === 'refund' ? <span className="text-[var(--down)]">−{gbp(f.total)}</span> : f.kind === 'return' ? 'Return requested' : f.kind === 'cancel' ? 'Cancelled' : gbp(f.total)} <span className="faint font-medium">· {app.platforms[f.platform]?.label}</span></b><small className="faint block truncate text-xs">{f.body}</small></span>
                        <small className="faint whitespace-nowrap text-xs">{ago(f.t)}</small>
                      </li>
                    ))}
                    {!dash?.feed.length && <li className="faint px-4 py-8 text-center text-[13px]">New sales and refunds appear here within a minute, with a chime and a notification.</li>}
                  </ul>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </motion.nav>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* top bar */}
        <motion.header className="grid grid-cols-[auto_1fr_auto] items-center gap-5 pb-5 pl-[104px] pr-7 pt-[22px]" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: EXPO }}>
          <button type="button" onClick={() => go('overview')} className="inline-flex min-w-0 items-center gap-3 rounded-[14px] text-left" aria-label="Celestial Vault: overview">
            <span className="grid h-10 w-10 flex-none place-items-center rounded-[13px] bg-[var(--pill)] text-[var(--on-pill)]"><VaultMark className="h-[22px] w-[22px]" /></span>
            <span className="grid min-w-0 leading-[1.2]"><b className="truncate text-[17px] font-bold tracking-[-0.02em]">Celestial Vault</b><small className="muted whitespace-nowrap text-xs">Sales · {live.length ? `${live.length} of 4 platforms live` : 'no platforms connected yet'}</small></span>
          </button>
          <div className="justify-self-center">
            <PillTabs<View> label="Primary" value={TABS.includes(view) ? view : null} onSelect={go} items={TABS.map((id) => ({ id, label: TITLES[id] }))} />
          </div>
          <div className="glass flex items-center gap-3 rounded-full px-4 py-2.5" aria-label="Platforms">
            {PLATFORM_IDS.map((p) => {
              const c = conns[p], on = c.configured || c.imported > 0;
              return <span key={p} title={`${app.platforms[p].label}: ${c.error ? `error: ${c.error}` : on ? `${c.orders} orders` : 'not connected'}`} className={`relative h-2.5 w-2.5 rounded-full ${c.running ? 'ping' : ''}`} style={{ background: c.error ? 'var(--down)' : on ? app.platforms[p].color : 'var(--line-2)', color: app.platforms[p].color }} />;
            })}
            <span className="sr-only">{live.length} platforms connected</span>
          </div>
        </motion.header>

        <main ref={mainRef} className="scroll min-w-0 flex-1 overflow-y-auto pb-10 pl-[104px] pr-7">
          <div className="mb-5 flex min-h-12 flex-wrap items-center gap-x-8 gap-y-3">
            <RiseTitle key={view} text={TITLES[view]} />
            {(view === 'overview' || view === 'orders') && (
              <motion.div initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: EXPO }}>
                <Segmented<RangeName> label="Date range" items={RANGES} value={range} onChange={setRange} />
              </motion.div>
            )}
            <div className={`ml-auto inline-flex h-[34px] items-center gap-2 rounded-full pl-3 pr-[13px] text-[13px] font-semibold ${errors.length ? 'bg-[var(--down-soft)] text-[var(--down)]' : 'glass'} ${syncing && !errors.length ? 'scan' : ''}`}>
              {errors.length ? <TriangleAlert size={15} aria-hidden="true" /> : <span className={`relative h-[7px] w-[7px] rounded-full ${live.length ? 'ping bg-[var(--up)] text-[var(--up)]' : 'bg-[var(--faint)]'}`} aria-hidden="true" />}
              {errors.length ? `${errors.map((p) => app.platforms[p].label).join(', ')} needs attention` : syncing ? <>Syncing <span className="faint font-medium">· reading orders, refunds and returns</span></> : live.length ? <>Live <span className="faint font-medium">· checked {ago(lastSync)}</span></> : <span className="muted">Connect a platform to go live</span>}
            </div>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={view} exit={{ opacity: 0, y: -8, transition: { duration: 0.18 } }}>
              {view === 'overview' && <Overview />}
              {view === 'orders' && <Orders />}
              {view === 'products' && <Products />}
              {view === 'connections' && <Connections />}
              {view === 'settings' && <SettingsView />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <Palette />

      {/* toasts */}
      <div className="pointer-events-none fixed inset-x-3 bottom-[18px] z-[90] grid justify-items-center gap-2" role="status" aria-live="polite">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div key={t.id} layout className={`pointer-events-auto flex max-w-[420px] items-start gap-2.5 rounded-[20px] py-2.5 pl-2.5 pr-4 text-[13.5px] font-semibold whitespace-pre-line shadow-[var(--shadow-pop)] ${t.tone === 'err' ? 'float text-[var(--ink)]' : 'bg-[var(--pill)] text-[var(--on-pill)]'}`}
              initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.2 } }} transition={{ duration: 0.45, ease: CALM }}>
              <span className={`grid h-[26px] w-[26px] flex-none place-items-center rounded-full ${t.tone === 'err' ? 'bg-[var(--down-soft)] text-[var(--down)]' : t.tone === 'refund' ? 'bg-[var(--down)] text-[#1d1612]' : 'bg-[var(--accent)] text-[#1d1612]'}`}>
                {t.tone === 'err' ? <TriangleAlert size={14} aria-hidden="true" /> : t.tone === 'sale' ? <Sparkles size={14} aria-hidden="true" /> : t.tone === 'refund' ? <Undo2 size={14} aria-hidden="true" /> : <Check size={14} strokeWidth={2.4} aria-hidden="true" />}
              </span>
              <span className="pt-[3px]">{t.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
