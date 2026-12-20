import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Download, ExternalLink, PackageOpen, Search, Truck, Undo2, ShoppingBag, Ban } from 'lucide-react';
import { useApp } from '@/lib/store';
import { PLATFORM_IDS, type Order, type Platform, type ReturnState, type Status } from '@/lib/api';
import { ago, gbp, num, ukDate } from '@/lib/format';
import { CALM, EXPO } from '@/lib/utils';
import { Count } from '@/components/ui/count';
import { Land } from '@/components/ui/land';
import { Segmented } from '@/components/ui/segmented';
import { Sheet } from '@/components/ui/sheet';
import { useSheen } from '@/components/ui/sheen';

type Tab = 'all' | 'paid' | 'refunds' | 'cancelled' | 'pending';
const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'paid', label: 'Paid' }, { id: 'refunds', label: 'Refunds and returns' }, { id: 'cancelled', label: 'Cancelled' }, { id: 'pending', label: 'Unpaid' }];
const openReturn = (o: Order) => o.returnState === 'requested' || o.returnState === 'open';
const inTab = (o: Order, t: Tab) => t === 'all' || (t === 'paid' ? o.status === 'paid' && !openReturn(o) : t === 'refunds' ? o.status === 'refunded' || o.status === 'partially_refunded' || openReturn(o) : o.status === t);
const RETURN: Partial<Record<NonNullable<ReturnState>, string>> = { requested: 'Return requested', open: 'Return in progress', declined: 'Return declined' };
export const STATUS: Record<Status, { label: string; color: string }> = {
  paid: { label: 'Paid', color: 'var(--up)' }, partially_refunded: { label: 'Part refunded', color: 'var(--warn)' }, refunded: { label: 'Refunded', color: 'var(--down)' },
  cancelled: { label: 'Cancelled', color: 'var(--faint)' }, pending: { label: 'Pending', color: 'var(--warn)' },
};
export function StatusDot({ s, ret = null }: { s: Status; ret?: ReturnState }) {
  const r = ret ? RETURN[ret] : null;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-[12.5px] font-medium">
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: STATUS[s].color }} aria-hidden="true" />{STATUS[s].label}</span>
      {r && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--warn)]"><PackageOpen size={11} aria-hidden="true" />{r}</span>}
    </span>
  );
}

export function Orders() {
  const { app, dash, call, dataTick, toast, orderQuery: q, setOrderQuery: setQ } = useApp();
  const [all, setAll] = useState<Order[]>([]);
  const [tab, setTab] = useState<Tab>('all');
  const [plat, setPlat] = useState<Platform | 'all'>('all');
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState<Order | null>(null);
  const from = dash?.range.from ?? 0;
  useEffect(() => {
    const t = setTimeout(() => { call<Order[]>('orders:list', { platform: plat === 'all' ? null : plat, q, from }, { quiet: true }).then(setAll).catch(() => {}); }, 160);
    return () => clearTimeout(t);
  }, [plat, q, from, dataTick, call]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, all.filter((o) => inTab(o, t.id)).length])) as Record<Tab, number>, [all]);
  const shown = all.filter((o) => inTab(o, tab));
  const sheen = useSheen<HTMLDivElement>();
  if (!app) return null;
  const P = app.platforms;
  const sold = all.filter((o) => o.status !== 'cancelled' && o.status !== 'pending');
  const paid = sold.reduce((a, o) => a + (o.gross ?? o.total), 0);
  const kept = sold.reduce((a, o) => a + o.total, 0);
  const refunded = sold.reduce((a, o) => a + (o.refunded || 0), 0);
  const stats = [
    { label: 'Orders', value: sold.length, f: num, meta: `${num(all.length - sold.length)} cancelled or unpaid not counted` },
    { label: 'Kept after refunds', value: kept, f: gbp, meta: `${gbp(paid)} paid · ${plat === 'all' ? 'all platforms' : P[plat].label}` },
    { label: 'Average order', value: sold.length ? Math.round(paid / sold.length) : 0, f: gbp, meta: 'what buyers paid' },
    { label: 'Refunded', value: refunded, f: gbp, meta: `${counts.refunds} order${counts.refunds === 1 ? '' : 's'} with a refund or return${paid ? ` · ${((refunded / paid) * 100).toFixed(1)}%` : ''}` },
  ];
  const exportCsv = async () => {
    setExporting(true);
    try { const r = await call<{ ok: boolean; rows?: number; file?: string }>('orders:export', { platform: plat === 'all' ? null : plat, from }); if (r.ok) toast(`Exported ${num(r.rows ?? 0)} orders to ${r.file}`); } catch { /* shown */ } finally { setExporting(false); }
  };
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Order figures" className="grid grid-cols-4 gap-4 max-[1180px]:grid-cols-2">
        {stats.map((s, i) => (
          <motion.div key={s.label} className="min-w-0" initial={{ opacity: 0, y: 22, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.85, ease: EXPO, delay: 0.08 + i * 0.07 }}>
            <div {...sheen} className={`${i === 0 ? 'lead' : 'glass'} sheen lift grid h-full min-w-0 content-start gap-1.5 px-5 py-[18px]`}>
              <p className="muted text-[12.5px] font-semibold">{s.label}</p>
              <p className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em]">{i === 3 && s.value ? '−' : ''}<Count value={s.value} format={s.f} duration={1.1} delay={0.25} /></p>
              <p className="faint truncate text-[12.5px]">{s.meta}</p>
            </div>
          </motion.div>
        ))}
      </section>
      <motion.div className="flex flex-wrap items-center gap-3" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.25 }}>
        <Segmented<Tab> label="Order status" items={TABS} value={tab} onChange={setTab} counts={counts} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Platform">
          {(['all', ...PLATFORM_IDS] as const).map((id) => (
            <button key={id} type="button" aria-pressed={plat === id} onClick={() => setPlat(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-[13px] text-[12.5px] font-semibold transition-colors ${plat === id ? 'bg-[var(--pill)] text-[var(--on-pill)]' : 'muted bg-[var(--glass-2)] shadow-[inset_0_0_0_1px_var(--line)] hover:text-[var(--ink)]'}`}>
              {id !== 'all' && <i className="h-2 w-2 rounded-full" style={{ background: P[id].color }} />}{id === 'all' ? 'All platforms' : P[id].label}
            </button>
          ))}
        </div>
        <label className="relative ml-auto min-w-0 flex-[1_1_220px] max-w-[320px]">
          <span className="sr-only">Search orders</span>
          <Search size={16} className="faint pointer-events-none absolute left-[13px] top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input data-search="" className="input rounded-full pl-9" placeholder="Order number, item or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={exporting || !all.length} onClick={exportCsv}><Download size={14} aria-hidden="true" />{exporting ? 'Exporting…' : 'Export CSV'}</button>
      </motion.div>
      <Land i={4} className="glass overflow-hidden" label="Orders">
        <div className="scroll overflow-x-auto">
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="muted bg-[var(--glass-2)] text-left text-xs">
                {['Order', 'Items', 'Placed', 'Platform', 'Kept', 'Fees', 'Status'].map((h, i) => <th key={h} scope="col" className={`whitespace-nowrap border-b border-[var(--line)] py-2.5 font-semibold ${i === 0 ? 'pl-5 pr-3.5' : i === 6 ? 'pl-3.5 pr-5' : 'px-3.5'} ${i === 4 || i === 5 ? 'text-right' : ''}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody key={`${tab}-${plat}`}>
              {shown.slice(0, 300).map((o, i) => (
                <motion.tr key={o.key} tabIndex={0} aria-label={`Order ${o.number}, ${gbp(o.total)}, ${STATUS[o.status].label}`} onClick={() => setOpen(o)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o); } }}
                  className="row cursor-pointer border-b border-[var(--line)] last:border-b-0 focus-visible:outline-offset-[-2px]" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: CALM, delay: Math.min(i, 12) * 0.03 + 0.08 }}>
                  <td className="h-[54px] whitespace-nowrap py-1.5 pl-5 pr-3.5 font-semibold">{o.number}</td>
                  <td className="w-full max-w-0 px-3.5 py-1.5"><b className="block truncate font-medium">{o.lines.map((l) => `${l.title}${l.qtyOrdered > 1 ? ` ×${l.qtyOrdered}` : ''}`).join(', ') || '—'}</b></td>
                  <td className="muted whitespace-nowrap px-3.5 py-1.5">{ukDate(o.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td className="whitespace-nowrap px-3.5 py-1.5"><span className="muted inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: P[o.platform].color }} />{P[o.platform].label}</span></td>
                  <td className="whitespace-nowrap px-3.5 py-1.5 text-right font-semibold">{gbp(o.status === 'cancelled' ? o.gross : o.total)}{o.refunded > 0 && o.status !== 'cancelled' ? <small className="block text-[11.5px] font-medium text-[var(--down)]">−{gbp(o.refunded)} refunded</small> : null}</td>
                  <td className="muted whitespace-nowrap px-3.5 py-1.5 text-right">{o.feesPending ? 'pending' : `${o.feesEstimated ? '≈ ' : ''}${gbp(o.fees)}`}</td>
                  <td className="whitespace-nowrap py-1.5 pl-3.5 pr-5"><StatusDot s={o.status} ret={o.returnState} /></td>
                </motion.tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <div className="muted grid place-items-center gap-1.5 px-4 py-14 text-center"><b className="text-[var(--ink)]">No orders here</b><span>Try another status, platform or date range, or clear the search.</span></div>}
          {shown.length > 300 && <p className="faint px-5 py-3 text-[12.5px]">Showing the newest 300 of {num(shown.length)}. Narrow the date range or search to see others.</p>}
        </div>
      </Land>
      <OrderSheet order={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function OrderSheet({ order, onClose }: { order: Order | null; onClose: () => void }) {
  const { app, call } = useApp();
  const [held, setHeld] = useState<Order | null>(order);
  useEffect(() => { if (order) setHeld(order); }, [order]);
  const o = order ?? held;
  if (!app) return null;
  const P = app.platforms;
  const e = o?.econ;
  const sale = o && o.status !== 'cancelled' && o.status !== 'pending';
  const when = (t: number) => ukDate(t, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const timeline = o ? [
    { at: o.createdAt, icon: ShoppingBag, color: 'var(--accent)', text: `Placed · ${gbp(o.gross ?? o.total)}` },
    ...(o.fulfilled === true ? [{ at: null as number | null, icon: Truck, color: 'var(--up)', text: 'Sent' }] : []),
    ...(o.refunds || []).map((r) => ({ at: r.at as number | null, icon: Undo2, color: 'var(--down)', text: `${r.kind === 'return' ? 'Returned and refunded' : 'Refunded'} · −${gbp(r.amount)}${r.lines?.length ? ` · ${r.lines.reduce((a, x) => a + x.qty, 0)} item${r.lines.reduce((a, x) => a + x.qty, 0) === 1 ? '' : 's'}${r.lines.some((x) => x.restocked) ? ' back in stock' : ''}` : ''}` })),
    ...(o.returnState && RETURN[o.returnState] ? [{ at: null as number | null, icon: PackageOpen, color: 'var(--warn)', text: RETURN[o.returnState]! }] : []),
    ...(o.status === 'cancelled' ? [{ at: o.updatedAt as number | null, icon: Ban, color: 'var(--faint)', text: 'Cancelled: not counted as a sale' }] : []),
  ] : [];
  return (
    <Sheet open={!!order} onClose={onClose} title={o ? `Order ${o.number}` : 'Order'}
      footer={o?.url ? <button type="button" className="btn btn-ink" onClick={() => call('open:url', { url: o.url }).catch(() => {})}>Open on {P[o.platform].label} <ExternalLink size={14} aria-hidden="true" /></button> : <button type="button" className="btn btn-ink" onClick={onClose}>Done</button>}>
      {o && (
        <>
          <div className="faint flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
            <StatusDot s={o.status} ret={o.returnState} />
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: P[o.platform].color }} />{P[o.platform].label}{o.source === 'csv' ? ' · imported' : ''}</span>
            <span>{ukDate(o.createdAt, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label="Items">
            <h3 className="text-[15px] font-semibold">Items</h3>
            <ul className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] list-none gap-3 p-0">
              {o.lines.map((l, i) => (
                <li key={i} className="flex min-w-0 items-center gap-3">
                  <span className="well grid h-10 w-10 flex-none place-items-center rounded-xl text-[12px] font-bold">{l.qtyOrdered}×</span>
                  <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{l.title}</b><small className="faint text-xs">{l.sku ? <span className="font-mono">{l.sku} · </span> : null}{gbp(l.unitPrice)} each{l.qty !== l.qtyOrdered && sale ? <span className="text-[var(--down)]"> · {l.qtyOrdered - l.qty} refunded</span> : ''}</small></span>
                  <b className="font-semibold">{gbp(l.unitPrice * l.qtyOrdered)}</b>
                </li>
              ))}
            </ul>
          </section>
          <section className="grid gap-2.5 border-t border-[var(--line)] pt-[18px]" aria-label="What happened">
            <h3 className="text-[15px] font-semibold">What happened</h3>
            <ol className="relative m-0 grid list-none gap-3 p-0 pl-1">
              <span className="absolute bottom-3 left-[15px] top-3 w-px bg-[var(--line-2)]" aria-hidden="true" />
              {timeline.map((x, i) => (
                <motion.li key={i} className="relative flex items-center gap-3 text-[13px]" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.45, ease: CALM, delay: 0.15 + i * 0.07 }}>
                  <span className="grid h-[22px] w-[22px] flex-none place-items-center rounded-full bg-[var(--float)] shadow-[0_0_0_1px_var(--line-2)]" style={{ color: x.color }}><x.icon size={12} strokeWidth={2.3} aria-hidden="true" /></span>
                  <span className="flex-1">{x.text}</span>
                  {x.at ? <small className="faint whitespace-nowrap text-[12px]" title={ago(x.at)}>{when(x.at)}</small> : null}
                </motion.li>
              ))}
            </ol>
          </section>
          <section className="grid gap-1.5 border-t border-[var(--line)] pt-[18px] text-[13.5px]" aria-label="Money">
            <h3 className="mb-1 text-[15px] font-semibold">Money</h3>
            {[['Items', o.itemsGross], ['Discounts', -o.discounts], ['Postage paid by buyer', o.shipping]].filter(([, v]) => v).map(([k, v]) => <div key={k as string} className="muted flex justify-between"><span>{k}</span><span>{gbp(v as number)}</span></div>)}
            <div className="flex justify-between font-semibold"><span>{sale ? 'Buyer paid' : 'Order value'}</span><span>{gbp(o.gross ?? o.total)}</span></div>
            {sale && o.refunded > 0 && <div className="flex justify-between text-[var(--down)]"><span>Refunded</span><span>−{gbp(o.refunded)}</span></div>}
            <div className="muted flex justify-between"><span>{o.feesEstimated ? 'Fees (estimated)' : 'Fees'}</span><span>{o.feesPending ? 'not settled yet' : `−${gbp(e?.fees ?? o.fees)}`}</span></div>
            {sale && <div className="muted flex justify-between"><span>Your postage</span><span>{e?.postage ? `−${gbp(e.postage)}` : o.fulfilled === false && o.status === 'refunded' ? 'not sent' : '—'}</span></div>}
            {sale && <div className="muted flex justify-between"><span>Cost of goods{(e?.refunds ?? []).some((r) => r.cogsBack) ? ' (after items back)' : ''}</span><span>{e && (e.cogs || !e.missingCost) ? (e.cogs ? `−${gbp(e.cogs)}` : gbp(0)) : 'no cost set'}</span></div>}
            <div className="mt-1 flex justify-between border-t border-dashed border-[var(--line-2)] pt-2 text-[15px] font-semibold"><span>Profit</span><span className={(e?.profit ?? 0) < 0 ? 'text-[var(--down)]' : ''}>{gbp(e?.profit ?? 0)}</span></div>
          </section>
        </>
      )}
    </Sheet>
  );
}
