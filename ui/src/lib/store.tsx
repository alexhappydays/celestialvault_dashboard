import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { invoke, errText, type AppState, type Dashboard, type RangeName } from './api';

export type View = 'overview' | 'orders' | 'products' | 'connections' | 'settings';
interface Toast { id: number; text: string; tone: 'ok' | 'err' | 'sale' | 'refund' }
interface Ctx {
  app: AppState | null; dash: Dashboard | null; range: RangeName; view: View; theme: 'dark' | 'light'; toasts: Toast[]; newKeys: Set<string>; syncing: boolean;
  setRange(r: RangeName): void; go(v: View): void; setTheme(t: 'dark' | 'light'): void;
  toast(text: string, tone?: Toast['tone']): void; reload(): Promise<void>;
  call<T = unknown>(ch: string, arg?: unknown, opts?: { quiet?: boolean }): Promise<T>;
  syncNow(): Promise<void>; dataTick: number;
  unread: number; markSeen(): void;
  orderQuery: string; setOrderQuery(q: string): void;
  palette: boolean; setPalette(v: boolean): void;
}
const C = createContext<Ctx | null>(null);
export const useApp = () => { const c = useContext(C); if (!c) throw new Error('outside AppProvider'); return c; };

/** A short two-note chime (WebAudio): rising for a new sale, a softer falling pair for a refund. */
function chime(kind: 'sale' | 'refund' = 'sale') {
  try {
    const ac = new AudioContext();
    const t = ac.currentTime;
    const notes = kind === 'sale' ? ([[880, 0], [1318.5, 0.12]] as const) : ([[659.3, 0], [493.9, 0.14]] as const);
    for (const [f, d] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.9);
      o.connect(g).connect(ac.destination); o.start(t + d); o.stop(t + d + 1);
    }
    setTimeout(() => ac.close().catch(() => {}), 1500);
  } catch { /* no audio device */ }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [app, setApp] = useState<AppState | null>(null);
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [range, setRangeState] = useState<RangeName>('30d');
  const [view, setView] = useState<View>('overview');
  const [theme, setThemeState] = useState<'dark' | 'light'>('dark');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [newKeys, setNewKeys] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [dataTick, setDataTick] = useState(0);
  const rangeRef = useRef(range); rangeRef.current = range;
  const [seenAt, setSeenAt] = useState<number>(() => { try { return Number(localStorage.getItem('cv.feedSeen')) || 0; } catch { return 0; } });
  const [orderQuery, setOrderQuery] = useState('');
  const [palette, setPalette] = useState(false);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'err' ? 6000 : 3200);
  }, []);
  const call = useCallback(async <T,>(ch: string, arg?: unknown, opts: { quiet?: boolean } = {}) => {
    try { return await invoke<T>(ch, arg); } catch (e) { if (!opts.quiet) toast(errText(e), 'err'); throw e; }
  }, [toast]);
  const loadDash = useCallback(async () => { try { setDash(await invoke<Dashboard>('dash:get', { rangeName: rangeRef.current })); } catch { /* shown elsewhere */ } }, []);
  const reload = useCallback(async () => {
    const a = await invoke<AppState>('app:state');
    setApp(a);
    if (a.settings.theme === 'light' || a.settings.theme === 'dark') setThemeState(a.settings.theme);
    await loadDash();
  }, [loadDash]);

  useEffect(() => { reload().catch(() => {}); }, [reload]);
  useEffect(() => { loadDash(); }, [range, loadDash]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => window.cv.on(({ type, data }) => {
    if (type === 'data') { loadDash(); setDataTick((n) => n + 1); }
    if (type === 'sync') { setApp((a) => (a ? { ...a, connections: data as AppState['connections'] } : a)); setSyncing(Object.values(data as AppState['connections']).some((c) => c.running)); }
    if (type === 'sale' || type === 'order-event') {
      const s = data as { key: string; kind?: string; title: string; body: string; quiet?: boolean };
      setNewKeys((k) => new Set(k).add(s.key));
      if (!s.quiet) {
        toast(`${s.title}\n${s.body}`, type === 'sale' ? 'sale' : 'refund');
        setApp((a) => { if (a?.settings.alerts.sound !== false) chime(type === 'sale' ? 'sale' : 'refund'); return a; });
      }
      loadDash();
    }
  }), [loadDash, toast]);
  /* relative times ("2 min ago") stay current */
  useEffect(() => { const t = setInterval(() => setDataTick((n) => n + 1), 30e3); return () => clearInterval(t); }, []);

  const setTheme = useCallback((t: 'dark' | 'light') => { setThemeState(t); invoke('settings:set', { theme: t }).catch(() => {}); }, []);
  const syncNow = useCallback(async () => {
    setSyncing(true);
    try { await invoke('sync:now', {}); toast('Synced'); } catch (e) { toast(errText(e), 'err'); } finally { setSyncing(false); }
  }, [toast]);

  const unread = (dash?.feed ?? []).filter((f) => f.t > seenAt).length;
  const markSeen = useCallback(() => { const t = Date.now(); setSeenAt(t); try { localStorage.setItem('cv.feedSeen', String(t)); } catch { /* storage off */ } }, []);
  const value = useMemo<Ctx>(() => ({ app, dash, range, view, theme, toasts, newKeys, syncing, setRange: setRangeState, go: setView, setTheme, toast, reload, call, syncNow, dataTick, unread, markSeen, orderQuery, setOrderQuery, palette, setPalette }),
    [app, dash, range, view, theme, toasts, newKeys, syncing, setTheme, toast, reload, call, syncNow, dataTick, unread, markSeen, orderQuery, palette]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
