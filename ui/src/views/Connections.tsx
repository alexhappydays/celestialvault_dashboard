import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, FileUp, LogIn, RefreshCw, Unplug } from 'lucide-react';
import { useApp } from '@/lib/store';
import { errText, invoke, type Platform, type TestResult } from '@/lib/api';
import { ago, num } from '@/lib/format';
import { CALM } from '@/lib/utils';
import { Field, Row } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';

type Result = { text: string; tone: 'ok' | 'err' | 'mut' } | null;

/** A text input whose draft survives live refreshes: the saved value only replaces it while untouched. */
function useDraft(saved: string) {
  const [v, setV] = useState(saved);
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setV(saved); }, [saved]);
  return { value: v, onChange: (e: { target: { value: string } }) => { touched.current = true; setV(e.target.value); }, reset: () => { touched.current = false; } };
}

function Code({ children }: { children: ReactNode }) { return <code className="well rounded-md px-1.5 py-px font-mono text-[12px] text-[var(--ink)]">{children}</code>; }
function Ext({ url, children }: { url: string; children: ReactNode }) {
  const { call } = useApp();
  return <button type="button" className="font-semibold text-[var(--ink)] underline decoration-[var(--line-2)] underline-offset-[3px] hover:decoration-current" onClick={() => call('open:url', { url }).catch(() => {})}>{children}</button>;
}

function Card({ i, p, sub, children }: { i: number; p: Platform; sub: string; children: ReactNode }) {
  const { app } = useApp();
  if (!app) return null;
  const c = app.connections[p], on = c.configured || c.imported > 0;
  const state = c.error ? { t: 'error', col: 'var(--down)' } : c.running ? { t: 'syncing…', col: 'var(--accent)' } : on ? { t: `${num(c.orders)} orders · ${c.lastSync ? `synced ${ago(c.lastSync)}` : c.lastImport ? `imported ${ago(c.lastImport)}` : 'connecting'}`, col: 'var(--up)' } : c.needsLogin ? { t: 'sign-in needed', col: 'var(--warn)' } : { t: 'not connected', col: 'var(--line-2)' };
  return (
    <motion.section aria-label={app.platforms[p].label} className="glass grid content-start gap-5 p-6" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: CALM, delay: 0.05 + i * 0.07 }}>
      <header className="flex items-start gap-3">
        <span className="mt-1.5 h-3 w-3 flex-none rounded-full" style={{ background: app.platforms[p].color }} aria-hidden="true" />
        <div className="min-w-0"><h2 className="text-[20px] font-semibold tracking-[-0.015em]">{app.platforms[p].label}</h2><p className="faint text-[12.5px]">{sub}</p></div>
        <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap pt-1.5 text-[12.5px] font-medium"><i className={`relative h-2 w-2 rounded-full ${c.running ? 'ping' : ''}`} style={{ background: state.col, color: state.col }} />{state.t}</span>
      </header>
      {c.error && <p className="rounded-[14px] bg-[var(--down-soft)] px-3.5 py-2.5 text-[13px] text-[var(--down)]">{c.error}</p>}
      {children}
    </motion.section>
  );
}
function Steps({ children }: { children: ReactNode }) { return <ol className="muted m-0 grid max-w-[68ch] list-decimal gap-2 pl-5 text-[13.5px] marker:text-[var(--faint)]">{children}</ol>; }
function Out({ r }: { r: Result }) { return r ? <p className={`text-[13px] ${r.tone === 'ok' ? 'text-[var(--up)]' : r.tone === 'err' ? 'text-[var(--down)]' : 'muted'}`}>{r.text}</p> : null; }

function Actions({ p, primary, configured }: { p: Platform; primary: ReactNode; configured: boolean }) {
  const { call, toast, reload } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {primary}
      {configured && <button type="button" className="btn" onClick={() => call('sync:now', { platform: p }).then(() => toast('Synced')).catch(() => {})}><RefreshCw size={14} aria-hidden="true" />Sync now</button>}
      {configured && <button type="button" className="btn btn-ghost btn-danger ml-auto" onClick={async () => { const r = await call<{ ok: boolean }>('platform:disconnect', { platform: p }).catch(() => null); if (r?.ok) { toast('Disconnected'); await reload(); } }}><Unplug size={14} aria-hidden="true" />Disconnect</button>}
    </div>
  );
}

function ShopifyCard() {
  const { app, call, reload } = useApp();
  const s = app!.settings.shopify;
  const shop = useDraft(s.shop), cid = useDraft(s.clientId);
  const [sec, setSec] = useState('');
  const [busy, setBusy] = useState(false), [r, setR] = useState<Result>(null);
  const connect = async () => {
    setBusy(true); setR({ text: 'Connecting…', tone: 'mut' });
    try {
      await call('settings:set', { shopify: { shop: shop.value, clientId: cid.value } }, { quiet: true });
      if (sec) { await call('secret:set', { name: 'shopifyClientSecret', value: sec }, { quiet: true }); setSec(''); }
      shop.reset(); cid.reset();
      const t = await call<TestResult>('connect:test', { platform: 'shopify' }, { quiet: true });
      setR(t.ok ? { text: `Connected: ${t.detail}. Loading your orders…`, tone: 'ok' } : { text: t.error ?? 'Not connected', tone: 'err' });
      await reload();
    } catch (e) { setR({ text: errText(e), tone: 'err' }); } finally { setBusy(false); }
  };
  const c = app!.connections.shopify;
  return (
    <Card i={0} p="shopify" sub="celestialvault.co.uk · read-only">
      {!c.configured && (
        <Steps>
          <li>In Shopify admin open <b>Settings › Apps › Develop apps</b>, then the <b>Dev Dashboard</b>, and create an app.</li>
          <li>Scopes <Code>read_orders</Code> <Code>read_all_orders</Code> <Code>read_products</Code>; release a version and install it.</li>
          <li>Under the app's <b>Settings › Protected customer data access</b>, select Level 1 <b>Customer data</b> only.</li>
          <li>Paste your store address, Client ID and Client secret here.</li>
        </Steps>
      )}
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Store address" wide><input className="input" placeholder="your-store.myshopify.com" spellCheck={false} {...shop} /></Field>
        <Field label="Client ID"><input className="input" spellCheck={false} {...cid} /></Field>
        <Field label="Client secret"><input className="input" type="password" autoComplete="off" placeholder={app!.secrets.shopifyClientSecret ? 'saved (type to replace)' : ''} value={sec} onChange={(e) => setSec(e.target.value)} /></Field>
      </div>
      <Actions p="shopify" configured={c.configured} primary={<button type="button" className="btn btn-ink" disabled={busy} onClick={connect}>{c.configured ? 'Save & test' : 'Save & connect'}</button>} />
      <Out r={r} />
    </Card>
  );
}

function EbayCard() {
  const { app, call, reload } = useApp();
  const s = app!.settings.ebay;
  const appId = useDraft(s.appId), ru = useDraft(s.ruName);
  const [cert, setCert] = useState('');
  const [busy, setBusy] = useState(false), [r, setR] = useState<Result>(null);
  const c = app!.connections.ebay;
  const login = async () => {
    setBusy(true); setR({ text: 'Opening eBay sign-in…', tone: 'mut' });
    try {
      await call('settings:set', { ebay: { appId: appId.value, ruName: ru.value } }, { quiet: true });
      if (cert) { await call('secret:set', { name: 'ebayCertId', value: cert }, { quiet: true }); setCert(''); }
      appId.reset(); ru.reset(); await reload();
      setR({ text: 'Sign in and press "Agree" in the eBay window.', tone: 'mut' });
      const t = await invoke<TestResult>('ebay:login');
      setR({ text: `Connected: ${t.detail}. Loading up to two years of orders…`, tone: 'ok' });
      await reload();
    } catch (e) { setR({ text: errText(e), tone: 'err' }); } finally { setBusy(false); }
  };
  return (
    <Card i={1} p="ebay" sub="ebay.co.uk · read-only">
      {!c.configured && (
        <Steps>
          <li>On <Ext url="https://developer.ebay.com/my/keys">eBay Developers › Application Keys</Ext> use the <b>Production</b> keyset (available once eBay has verified your developer account).</li>
          <li>Under <b>User Tokens › Get a Token from eBay via Your Application › Add eBay Redirect URL</b>, set the accepted URL to <Code>https://www.celestialvault.co.uk/ebay-connected</Code>, the declined URL to <Code>…/ebay-declined</Code>, tick <b>OAuth Enabled</b>. The pages never need to exist.</li>
          <li>Paste the App ID, Cert ID and RuName, then sign in.</li>
        </Steps>
      )}
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="App ID (Client ID)" wide><input className="input" spellCheck={false} placeholder="Name-App-PRD-…" {...appId} /></Field>
        <Field label="Cert ID (Client secret)"><input className="input" type="password" autoComplete="off" placeholder={app!.secrets.ebayCertId ? 'saved (type to replace)' : 'PRD-…'} value={cert} onChange={(e) => setCert(e.target.value)} /></Field>
        <Field label="RuName"><input className="input" spellCheck={false} {...ru} /></Field>
      </div>
      <Actions p="ebay" configured={c.configured} primary={<button type="button" className={`btn ${c.configured ? '' : 'btn-ink'}`} disabled={busy} onClick={login}><LogIn size={14} aria-hidden="true" />{c.configured ? 'Sign in again' : 'Sign in with eBay'}</button>} />
      <Out r={r} />
    </Card>
  );
}

function TiktokCard() {
  const { app, call, reload, toast } = useApp();
  const t = app!.settings.tiktok;
  const rates = t.csvRates ?? { commission: '9', fixed: '0.5' };
  const [com, setCom] = useState(rates.commission), [fix, setFix] = useState(rates.fixed);
  useEffect(() => { setCom(rates.commission); setFix(rates.fixed); }, [rates.commission, rates.fixed]);
  const [busy, setBusy] = useState(false), [r, setR] = useState<Result>(null);
  const [api, setApi] = useState(false);
  const key = useDraft(t.appKey), svc = useDraft(t.serviceId);
  const [sec, setSec] = useState('');
  const c = app!.connections.tiktok;
  const doImport = async () => {
    setBusy(true);
    try {
      const res = await invoke<{ ok: boolean; cancelled?: boolean; read: number; added: number; updated: number; file: string }>('tiktok:import');
      if (res.ok) { setR({ text: `${res.file}: ${num(res.read)} orders read, ${num(res.added)} new, ${num(res.updated)} updated.`, tone: 'ok' }); await reload(); }
    } catch (e) { setR({ text: errText(e), tone: 'err' }); } finally { setBusy(false); }
  };
  const saveRates = () => call('settings:set', { tiktok: { csvRates: { commission: com, fixed: fix } } }).then(reload).then(() => toast('TikTok fee rates saved: imported orders re-estimated')).catch(() => { setCom(rates.commission); setFix(rates.fixed); });
  const authorise = async () => {
    setBusy(true); setR({ text: 'Opening TikTok Shop…', tone: 'mut' });
    try {
      await call('settings:set', { tiktok: { appKey: key.value, serviceId: svc.value } }, { quiet: true });
      if (sec) { await call('secret:set', { name: 'tiktokAppSecret', value: sec }, { quiet: true }); setSec(''); }
      key.reset(); svc.reset(); await reload();
      const res = await invoke<TestResult>('tiktok:login');
      setR({ text: `Connected: ${res.detail}.`, tone: 'ok' }); await reload();
    } catch (e) { setR({ text: errText(e), tone: 'err' }); } finally { setBusy(false); }
  };
  return (
    <Card i={2} p="tiktok" sub={c.configured ? 'UK shop · live through the API' : 'UK shop · imported from Seller Center'}>
      <Steps>
        <li>In <Ext url="https://seller-uk.tiktok.com/order">TikTok Shop Seller Center › Orders</Ext>, pick a date range and press <b>Export</b>, choosing <b>CSV</b>.</li>
        <li>Press <b>Import orders</b> and choose the file. Importing again updates orders already in the app, so a fresh export any time keeps it current.</li>
      </Steps>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ink" disabled={busy} onClick={doImport}><FileUp size={15} aria-hidden="true" />Import orders</button>
        {c.imported > 0 && <span className="faint text-[12.5px]">{num(c.imported)} imported{c.lastImport ? ` · last ${ago(c.lastImport)}` : ''}</span>}
        {(c.configured || c.imported > 0) && <button type="button" className="btn btn-ghost btn-danger ml-auto" onClick={async () => { const x = await call<{ ok: boolean }>('platform:disconnect', { platform: 'tiktok' }).catch(() => null); if (x?.ok) { toast('TikTok Shop removed'); await reload(); } }}><Unplug size={14} aria-hidden="true" />Remove</button>}
      </div>
      <Out r={r} />
      <div className="grid gap-3 border-t border-[var(--line)] pt-4">
        <Row title="Fee estimate" desc="Exports have no fees. UK standard: 9% commission on the sale including postage, plus £0.50 per self-shipped order.">
          <span className="flex items-center gap-1.5">
            <input aria-label="TikTok commission percent" className="input h-9 w-[78px] text-right" inputMode="decimal" value={com} onChange={(e) => setCom(e.target.value)} onBlur={() => com !== rates.commission && saveRates()} /><span className="muted text-[13px]">% + £</span>
            <input aria-label="TikTok fee per order" className="input h-9 w-[72px] text-right" inputMode="decimal" value={fix} onChange={(e) => setFix(e.target.value)} onBlur={() => fix !== rates.fixed && saveRates()} />
          </span>
        </Row>
      </div>
      <div className="border-t border-[var(--line)] pt-3">
        <button type="button" aria-expanded={api} onClick={() => setApi((x) => !x)} className="muted inline-flex items-center gap-1.5 text-[13px] font-semibold hover:text-[var(--ink)]"><ChevronDown size={15} aria-hidden="true" className={`transition-transform ${api ? 'rotate-180' : ''}`} />Live connection (needs TikTok Partner Center)</button>
        {api && (
          <div className="mt-3 grid gap-3.5">
            <p className="faint text-[12.5px]">Partner Center needs a registered business. Once you have one, make a <b>Seller in-house</b> app with Order and Finance scopes and the redirect URL <Code>https://www.celestialvault.co.uk/tiktok-connected</Code>.</p>
            <div className="grid gap-3.5 sm:grid-cols-3">
              <Field label="App Key"><input className="input" spellCheck={false} {...key} /></Field>
              <Field label="App Secret"><input className="input" type="password" autoComplete="off" placeholder={app!.secrets.tiktokAppSecret ? 'saved' : ''} value={sec} onChange={(e) => setSec(e.target.value)} /></Field>
              <Field label="Service ID"><input className="input" spellCheck={false} {...svc} /></Field>
            </div>
            <div><button type="button" className="btn" disabled={busy} onClick={authorise}><LogIn size={14} aria-hidden="true" />{c.configured ? 'Authorise again' : 'Authorise on TikTok'}</button></div>
          </div>
        )}
      </div>
    </Card>
  );
}

function WhatnotCard() {
  const { app, call, reload, toast } = useApp();
  const rates = app!.settings.whatnot.rates;
  const [tok, setTok] = useState('');
  const [v, setV] = useState(rates);
  useEffect(() => { setV(rates); }, [rates]);
  const [busy, setBusy] = useState(false), [r, setR] = useState<Result>(null);
  const c = app!.connections.whatnot;
  const save = (next = v) => call('settings:set', { whatnot: { rates: next } }).then(reload).then(() => toast('Whatnot fee rates saved: orders re-estimated')).catch(() => setV(rates));
  const connect = async () => {
    setBusy(true); setR({ text: 'Connecting…', tone: 'mut' });
    try {
      if (tok) { await call('secret:set', { name: 'whatnotToken', value: tok }, { quiet: true }); setTok(''); }
      const t = await call<TestResult>('connect:test', { platform: 'whatnot' }, { quiet: true });
      setR(t.ok ? { text: `Connected: ${t.detail}. Loading every order; the first load can take a few minutes.`, tone: 'ok' } : { text: t.error ?? 'Not connected', tone: 'err' });
      await reload();
    } catch (e) { setR({ text: errText(e), tone: 'err' }); } finally { setBusy(false); }
  };
  const rateInput = (k: 'commission' | 'processing' | 'fixed', label: string, w = 'w-[78px]') => (
    <input aria-label={label} className={`input h-9 ${w} text-right`} inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={() => v[k] !== rates[k] && save()} />
  );
  return (
    <Card i={3} p="whatnot" sub="shows and Buy It Now · read-only">
      {!c.configured && (
        <Steps>
          <li>As the account owner open <Ext url="https://www.whatnot.com/dashboard/developer?tab=tokens">Whatnot › Developer › Personal access tokens</Ext> and press <b>Generate new token</b>.</li>
          <li>Name it <Code>Celestial Vault Sales</Code>, tick only <b>Orders: read</b>, copy the token (shown once) and paste it here.</li>
        </Steps>
      )}
      <Field label="Access token"><input className="input" type="password" autoComplete="off" placeholder={app!.secrets.whatnotToken ? 'saved (paste a new one to replace)' : 'wn_pat_tk_…'} value={tok} onChange={(e) => setTok(e.target.value)} /></Field>
      <div className="grid gap-3 border-t border-[var(--line)] pt-4">
        <Row title="Commission" desc="of the sale price">{<span className="flex items-center gap-1.5">{rateInput('commission', 'Whatnot commission percent')}<span className="muted text-[13px]">%</span></span>}</Row>
        <Row title="Payment processing" desc="of the order total, plus a fixed fee">{<span className="flex items-center gap-1.5">{rateInput('processing', 'Whatnot processing percent')}<span className="muted text-[13px]">% + £</span>{rateInput('fixed', 'Whatnot fixed fee', 'w-[72px]')}</span>}</Row>
        <Row title="VAT on fees" desc="off if you gave Whatnot a VAT number"><Switch label="VAT on Whatnot fees" on={v.vat !== false} onChange={(x) => { const n = { ...v, vat: x }; setV(n); save(n); }} /></Row>
        <p className="faint text-[12px]">Whatnot's API reports no fees, so they're estimated with these rates (UK standard). Your Whatnot statement has the exact figures.</p>
      </div>
      <Actions p="whatnot" configured={c.configured} primary={<button type="button" className="btn btn-ink" disabled={busy} onClick={connect}>{c.configured ? 'Save & test' : 'Save & connect'}</button>} />
      <Out r={r} />
    </Card>
  );
}

export function Connections() {
  const { app } = useApp();
  if (!app) return null;
  return (
    <div className="grid grid-cols-2 gap-4 max-[1180px]:grid-cols-1">
      <ShopifyCard /><EbayCard /><TiktokCard /><WhatnotCard />
    </div>
  );
}
