import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ExternalLink, Search } from 'lucide-react';
import { useApp } from '@/lib/store';
import { PLATFORM_IDS, type Order, type Platform, type Status } from '@/lib/api';
import { gbp, num, ukDate } from '@/lib/format';
import { CALM, EXPO } from '@/lib/utils';
import { Count } from '@/components/ui/count';
import { Land } from '@/components/ui/land';
import { Segmented } from '@/components/ui/segmented';
import { Sheet } from '@/components/ui/sheet';

type Tab = 'all' | 'paid' | 'refunds' | 'cancelled' | 'pending';
const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'paid', label: 'Paid' }, { id: 'refunds', label: 'Refunds' }, { id: 'cancelled', label: 'Cancelled' }, { id: 'pending', label: 'Pending' }];
const inTab = (o: Order, t: Tab) => t === 'all' || (t === 'paid' ? o.status === 'paid' : t === 'refunds' ? o.status === 'refunded' || o.status === 'partially_refunded' : o.status === t);
export const STATUS: Record<Status, { label: string; color: string }> = {
  paid: { label: 'Paid', color: 'var(--up)' }, partially_refunded: { label: 'Part refunded', color: 'var(--warn)' }, refunded: { label: 'Refunded', color: 'var(--down)' },
  cancelled: { label: 'Cancelled', color: 'var(--faint)' }, pending: { label: 'Pending', color: 'var(--warn)' },
};
export function StatusDot({ s }: { s: Status }) {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium"><span className="h-2 w-2 rounded-full" style={{ background: STATUS[s].color }} aria-hidden="true" />{STATUS[s].label}</span>;
}

export function Orders() {
  const { app, dash, call, dataTick } = useApp();
  const [all, setAll] = useState<Order[]>([]);
  const [tab, setTab] = useState<Tab>('all');
  const [plat, setPlat] = useState<Platform | 'all'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Order | null>(null);
  const from = dash?.range.from ?? 0;
  useEffect(() => {
    const t = setTimeout(() => { call<Order[]>('orders:list', { platform: plat === 'all' ? null : plat, q, from }, { quiet: true }).then(setAll).catch(() => {}); }, 160);
    return () => clearTimeout(t);
  }, [plat, q, from, dataTick, call]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, all.filter((o) => inTab(o, t.id)).length])) as Record<Tab, number>, [all]);
  const shown = all.filter((o) => inTab(o, tab));
  if (!app) return null;
  const P = app.platforms;
  const counted = all.filter((o) => o.status === 'paid' || o.status === 'partially_refunded');
  const sales = counted.reduce((a, o) => a + o.total, 0);
  const stats = [
    { label: 'Orders that count', value: counted.length, f: num, meta: `${num(all.length)} in this period in all` },
    { label: 'Sales', value: sales, f: gbp, meta: plat === 'all' ? 'all platforms' : P[plat].label },
    { label: 'Average order', value: counted.length ? Math.round(sales / counted.length) : 0, f: gbp, meta: 'after refunds' },
    { label: 'Refunded', value: all.reduce((a, o) => a + (o.refunded || 0), 0), f: gbp, meta: `${counts.refunds} orders with a refund` },
  ];
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Order figures" className="grid grid-cols-4 gap-4 max-[1180px]:grid-cols-2">
        {stats.map((s, i) => (
          <motion.div key={s.label} className={`${i === 0 ? 'lead' : 'glass'} grid min-w-0 content-start gap-1.5 px-5 py-[18px]`} initial={{ opacity: 0, y: 22, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.85, ease: EXPO, delay: 0.08 + i * 0.07 }}>
            <p className="muted text-[12.5px] font-semibold">{s.label}</p>
            <p className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em]"><Count value={s.value} format={s.f} duration={1.1} delay={0.25} /></p>
            <p className="faint truncate text-[12.5px]">{s.meta}</p>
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
          <input className="input rounded-full pl-9" placeholder="Order number, item or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </motion.div>
      <Land i={4} className="glass overflow-hidden" label="Orders">
        <div className="scroll overflow-x-auto">
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="muted bg-[var(--glass-2)] text-left text-xs">
                {['Order', 'Items', 'Placed', 'Platform', 'Total', 'Fees', 'Status'].map((h, i) => <th key={h} scope="col" className={`whitespace-nowrap border-b border-[var(--line)] py-2.5 font-semibold ${i === 0 ? 'pl-5 pr-3.5' : i === 6 ? 'pl-3.5 pr-5' : 'px-3.5'} ${i === 4 || i === 5 ? 'text-right' : ''}`}>{h}</th>)}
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
                  <td className="whitespace-nowrap px-3.5 py-1.5 text-right font-semibold">{gbp(o.total)}</td>
                  <td className="muted whitespace-nowrap px-3.5 py-1.5 text-right">{o.feesPending ? 'pending' : `${o.feesEstimated ? '≈ ' : ''}${gbp(o.fees)}`}</td>
                  <td className="whitespace-nowrap py-1.5 pl-3.5 pr-5"><StatusDot s={o.status} /></td>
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
  const post = o ? Number(app.settings.postage?.[o.platform] || 0) * 100 : 0;
  const counts = o && (o.status === 'paid' || o.status === 'partially_refunded');
  const profit = o ? (counts ? o.total - Math.round(post) - (o.cogs || 0) : 0) - o.fees : 0;
  return (
    <Sheet open={!!order} onClose={onClose} title={o ? `Order ${o.number}` : 'Order'}
      footer={o?.url ? <button type="button" className="btn btn-ink" onClick={() => call('open:url', { url: o.url }).catch(() => {})}>Open on {P[o.platform].label} <ExternalLink size={14} aria-hidden="true" /></button> : <button type="button" className="btn btn-ink" onClick={onClose}>Done</button>}>
      {o && (
        <>
          <div className="faint flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
            <StatusDot s={o.status} />
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: P[o.platform].color }} />{P[o.platform].label}{o.source === 'csv' ? ' · imported' : ''}</span>
            <span>{ukDate(o.createdAt, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label="Items">
            <h3 className="text-[15px] font-semibold">Items</h3>
            <ul className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] list-none gap-3 p-0">
              {o.lines.map((l, i) => (
                <li key={i} className="flex min-w-0 items-center gap-3">
                  <span className="well grid h-10 w-10 flex-none place-items-center rounded-xl text-[12px] font-bold">{l.qtyOrdered}×</span>
                  <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{l.title}</b><small className="faint text-xs">{l.sku ? <span className="font-mono">{l.sku} · </span> : null}{gbp(l.unitPrice)} each{l.qty !== l.qtyOrdered ? ` · ${l.qty} kept` : ''}</small></span>
                  <b className="font-semibold">{gbp(l.unitPrice * l.qtyOrdered)}</b>
                </li>
              ))}
            </ul>
          </section>
          <section className="grid gap-1.5 border-t border-[var(--line)] pt-[18px] text-[13.5px]" aria-label="Money">
            <h3 className="mb-1 text-[15px] font-semibold">Money</h3>
            {[['Items', o.itemsGross], ['Discounts', -o.discounts], ['Postage paid by buyer', o.shipping], ['Refunded', -o.refunded]].filter(([, v]) => v).map(([k, v]) => <div key={k as string} className="muted flex justify-between"><span>{k}</span><span>{gbp(v as number)}</span></div>)}
            <div className="flex justify-between font-semibold"><span>Sale</span><span>{gbp(o.total)}</span></div>
            <div className="muted flex justify-between"><span>{o.feesEstimated ? 'Fees (estimated)' : 'Fees'}</span><span>{o.feesPending ? 'not settled yet' : `−${gbp(o.fees)}`}</span></div>
            {counts && <div className="muted flex justify-between"><span>Your postage</span><span>−{gbp(Math.round(post))}</span></div>}
            {counts && <div className="muted flex justify-between"><span>Cost of goods</span><span>{o.cogs ? `−${gbp(o.cogs)}` : 'no cost set'}</span></div>}
            <div className="mt-1 flex justify-between border-t border-dashed border-[var(--line-2)] pt-2 text-[15px] font-semibold"><span>Profit</span><span className={profit < 0 ? 'text-[var(--down)]' : ''}>{gbp(profit)}</span></div>
          </section>
        </>
      )}
    </Sheet>
  );
}
