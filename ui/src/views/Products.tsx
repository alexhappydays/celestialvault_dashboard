import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Link2, Plus, Sparkles, X } from 'lucide-react';
import { useApp } from '@/lib/store';
import type { ProductGroup, ProductTable } from '@/lib/api';
import { gbp, num } from '@/lib/format';
import { CALM } from '@/lib/utils';
import { Count } from '@/components/ui/count';
import { Land } from '@/components/ui/land';

/** An input that keeps its own draft: refreshes only replace it while it is not being edited. */
function DraftInput({ value, onSave, className, placeholder, label, mono = false, money = false }: { value: string; onSave: (v: string) => Promise<unknown>; className?: string; placeholder?: string; label: string; mono?: boolean; money?: boolean }) {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);
  const commit = async () => {
    editing.current = false;
    if (draft.trim() === value) return;
    try { await onSave(draft.trim()); } catch { setDraft(value); }
  };
  return (
    <span className="relative inline-flex">
      {money && <span className="faint pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px]">£</span>}
      <input aria-label={label} className={`input h-9 ${money ? 'pl-6 text-right' : ''} ${mono ? 'font-mono text-[12.5px] tracking-[.02em]' : ''} ${className ?? ''}`} value={draft} placeholder={placeholder} inputMode={money ? 'decimal' : undefined}
        onFocus={() => { editing.current = true; }} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(value); editing.current = false; (e.target as HTMLInputElement).blur(); } }} />
    </span>
  );
}

export function Products() {
  const { app, call, toast, dataTick } = useApp();
  const [t, setT] = useState<ProductTable | null>(null);
  const [bulk, setBulk] = useState(false);
  const load = useCallback(() => call<ProductTable>('products:table', undefined, { quiet: true }).then(setT).catch(() => {}), [call]);
  useEffect(() => { load(); }, [load, dataTick]);
  if (!app || !t) return null;
  const P = app.platforms;
  const byRef = new Map(t.rows.map((r) => [r.ref, r]));
  const loose = t.rows.filter((r) => !r.group);
  const priced = t.groups.filter((g) => g.cost != null).length;
  const act = async (ch: string, arg: unknown, msg?: string) => { await call(ch, arg); if (msg) toast(msg); await load(); };
  // Every listing in the product: matched by hand (members) or by the same SKU (the engine sets row.group for both).
  const memberRows = (g: ProductGroup) => t.rows.filter((r) => r.group === g.id || g.members.includes(r.ref));
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Product figures" className="grid grid-cols-3 gap-4">
        {[
          { label: 'Products', value: t.groups.length, meta: `${num(t.rows.length)} listings across your platforms`, lead: true },
          { label: 'With a cost', value: priced, meta: t.groups.length ? `${Math.round((priced / t.groups.length) * 100)}% of products, so profit is exact for them` : 'add a product to start' },
          { label: 'Not matched yet', value: loose.length, meta: loose.length ? 'listings not in a product' : 'every listing belongs to a product' },
        ].map((s, i) => (
          <motion.div key={s.label} className={`${s.lead ? 'lead' : 'glass'} grid gap-1.5 px-5 py-[18px]`} initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: CALM, delay: 0.08 + i * 0.07 }}>
            <p className="muted text-[12.5px] font-semibold">{s.label}</p>
            <p className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em]"><Count value={s.value} format={num} delay={0.2} /></p>
            <p className="faint text-[12.5px]">{s.meta}</p>
          </motion.div>
        ))}
      </section>

      {t.suggestions.length > 0 && (
        <Land i={1} className="glass grid gap-3 px-5 py-4" label="Suggested matches">
          <header className="flex items-center gap-2"><Sparkles size={16} className="text-[var(--accent)]" aria-hidden="true" /><b className="text-[14px]">{t.suggestions.length} listing{t.suggestions.length === 1 ? ' looks' : 's look'} like something you already sell</b><span className="faint text-[12.5px]">nothing is merged until you say so</span></header>
          <ul className="m-0 grid list-none gap-2 p-0">
            {t.suggestions.slice(0, 6).map((s) => {
              const r = byRef.get(s.ref), g = s.group ? t.groups.find((x) => x.id === s.group) : null, w = s.with ? byRef.get(s.with) : null;
              if (!r) return null;
              return (
                <li key={s.ref} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <i className="h-2 w-2 rounded-full" style={{ background: P[r.platform].color }} /><span className="min-w-0 max-w-[340px] truncate">{r.title}</span>
                  <Link2 size={14} className="faint" aria-hidden="true" /><span className="muted min-w-0 max-w-[340px] truncate">{g ? g.name : w ? `${w.title} (${P[w.platform].label})` : ''}</span>
                  <span className="faint">{Math.round(s.score * 100)}% alike</span>
                  <button type="button" className="btn btn-sm ml-auto" onClick={() => (g ? act('products:assign', { ref: r.ref, group: g.id }, 'Matched') : act('products:create', { name: w ? w.title : r.title, sku: (w && w.sku) || r.sku || '', members: [s.with, s.ref] }, 'Matched: add its cost below'))}>Match</button>
                </li>
              );
            })}
          </ul>
        </Land>
      )}

      <Land i={2} className="glass overflow-hidden" label="Your products">
        <header className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-5"><h2 className="text-[15px] font-semibold">Your products</h2><span className="faint text-[12.5px]">a product groups the same item across platforms; listings with the same SKU match by themselves</span></header>
        {t.groups.length ? (
          <table className="w-full border-collapse text-[13.5px]">
            <thead><tr className="faint text-left text-xs"><th className="py-2 pl-5 pr-3 font-semibold">Product</th><th className="px-3 py-2 font-semibold">SKU</th><th className="px-3 py-2 font-semibold">Item cost</th><th className="px-3 py-2 font-semibold">Listings</th><th className="py-2 pl-3 pr-5 text-right font-semibold">Sold</th></tr></thead>
            <tbody>
              {t.groups.map((g) => {
                const rows = memberRows(g);
                return (
                  <tr key={g.id} className="border-t border-[var(--line)] align-top">
                    <td className="py-3 pl-5 pr-3"><DraftInput label={`Name of ${g.name}`} value={g.name} className="w-[min(340px,26vw)]" onSave={(v) => act('products:update', { id: g.id, name: v }, 'Name saved')} /></td>
                    <td className="px-3 py-3"><DraftInput label={`SKU of ${g.name}`} value={g.sku ?? ''} placeholder="CV-…" mono className="w-[170px]" onSave={(v) => act('products:update', { id: g.id, sku: v.toUpperCase() }, 'SKU saved')} /></td>
                    <td className="px-3 py-3"><DraftInput label={`Item cost of ${g.name}`} value={g.cost == null ? '' : (g.cost / 100).toFixed(2)} placeholder="0.00" money className="w-[110px]" onSave={(v) => act('products:update', { id: g.id, cost: v === '' ? null : Number(v.replace(/[£,]/g, '')) }, 'Cost saved')} /></td>
                    <td className="px-3 py-3">
                      <span className="flex flex-wrap gap-1.5">
                        {rows.map((r) => {
                          const byHand = g.members.includes(r.ref);
                          return (
                            <span key={r.ref} className={`well inline-flex items-center gap-1.5 rounded-full py-1 pl-2.5 text-[12px] ${byHand ? 'pr-1' : 'pr-2.5'}`} title={`${r.title}${byHand ? '' : ' · matched by SKU'}`}>
                              <i className="h-2 w-2 rounded-full" style={{ background: P[r.platform].color }} />{P[r.platform].label}
                              {byHand && <button type="button" aria-label={`Remove the ${P[r.platform].label} listing from ${g.name}`} className="faint grid h-5 w-5 place-items-center rounded-full hover:bg-[var(--well)] hover:text-[var(--down)]" onClick={() => act('products:unassign', { ref: r.ref })}><X size={12} aria-hidden="true" /></button>}
                            </span>
                          );
                        })}
                        {!rows.length && <span className="faint text-[12px]">no listings yet</span>}
                      </span>
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right">{(() => { const u = rows.reduce((a, r) => a + r.units, 0), back = rows.reduce((a, r) => a + (r.returned || 0), 0); return <><b>{num(u)}</b>{back ? <small className="ml-1.5 text-[11.5px] text-[var(--down)]" title={`${back} refunded or returned`}>−{back} · {Math.round((back / Math.max(1, u)) * 100)}%</small> : null}<small className="faint block text-[12px]">{gbp(rows.reduce((a, r) => a + r.revenue, 0))} kept</small></>; })()}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="faint px-5 pb-6 text-[13px]">No products yet. Make one from a listing below, then add its cost.</p>}
      </Land>

      {loose.length > 0 && (
        <Land i={3} className="glass overflow-hidden" label="Listings not matched">
          <header className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-5">
            <h2 className="text-[15px] font-semibold">Listings not in a product</h2><span className="faint text-[12.5px]">{loose.length} from your orders and catalogues</span>
            <button type="button" className="btn btn-sm ml-auto" disabled={bulk} onClick={async () => { setBulk(true); let n = 0; try { for (const r of loose) { await call('products:create', { name: r.title, sku: r.sku || '', members: [r.ref] }); n++; } } catch { /* the error was shown */ } finally { setBulk(false); if (n) toast(`${n} products created: add their costs above`); await load(); } }}><Plus size={14} aria-hidden="true" />{bulk ? 'Creating…' : 'One product per listing'}</button>
          </header>
          <table className="w-full border-collapse text-[13.5px]">
            <tbody>
              {loose.slice(0, 100).map((r) => (
                <tr key={r.ref} className="row border-t border-[var(--line)]">
                  <td className="w-full max-w-0 py-2.5 pl-5 pr-3"><span className="flex min-w-0 items-center gap-2"><i className="h-2 w-2 flex-none rounded-full" style={{ background: P[r.platform].color }} /><b className="truncate font-medium">{r.title}</b></span></td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px]">{r.sku || <span className="faint font-sans">no SKU</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right"><b>{r.units}</b> <span className="faint">sold</span>{r.returned ? <small className="ml-1.5 text-[11.5px] text-[var(--down)]">−{r.returned}</small> : null}</td>
                  <td className="whitespace-nowrap py-2 pl-3 pr-5">
                    <span className="flex items-center justify-end gap-2">
                      {t.groups.length > 0 && (
                        <select aria-label={`Add ${r.title} to a product`} className="input h-8 w-[190px] text-[12.5px]" value="" onChange={(e) => { if (e.target.value) act('products:assign', { ref: r.ref, group: e.target.value }, 'Added'); }}>
                          <option value="">Add to a product…</option>
                          {t.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                      )}
                      <button type="button" className="btn btn-sm" onClick={() => act('products:create', { name: r.title, sku: r.sku || '', members: [r.ref] }, 'Product created: add its cost above')}>New product</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Land>
      )}
    </div>
  );
}
