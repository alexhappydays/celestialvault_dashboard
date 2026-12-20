'use strict';
// One order shape for every platform. Money is in integer pence (GBP) so totals never drift.
//
// Order {
//   key: 'shopify:<id>', platform, id, number, createdAt (ms), updatedAt (ms),
//   status: 'paid' | 'partially_refunded' | 'refunded' | 'cancelled' | 'pending',
//   currency: 'GBP',
//   itemsGross   price x quantity ordered, before discounts
//   discounts    order discounts
//   shipping     postage charged to the buyer
//   tax
//   gross        what the buyer paid at checkout (the sale, before any refund)
//   total        what the seller keeps after refunds (gross - refunded); 0 when cancelled
//   refunded     amount refunded so far
//   refunds: [{ id, at (ms), amount, kind: 'refund' | 'return', lines: [{ i, qty, restocked }] | null }]
//                every refund, dated when it happened. lines (index into `lines`) when the platform says
//                which items; restocked = the units came back to you (a return, or refunded before dispatch)
//   returnState  null | 'requested' | 'open' | 'declined' | 'closed'  (a return in progress, if the platform says)
//   fulfilled    true (shipped) | false (not shipped) | null (unknown)
//   fees         platform and payment fees charged on the order
//   lines: [{ sku, title, productRef, variantRef, qty (kept after refunds), qtyOrdered, unitPrice }]
//   url          the order's page on the platform, if known
// }
//
// A cancellation is not a sale: a cancelled order counts nowhere. A refund is a separate event on the day it
// happened, so a refund today lowers today's figures, not the day the order was placed.
const PLATFORMS = Object.freeze({
  shopify: { label: 'Shopify', color: 'oklch(0.80 0.07 150)' },
  ebay: { label: 'eBay', color: 'oklch(0.74 0.07 250)' },
  tiktok: { label: 'TikTok Shop', color: 'oklch(0.74 0.09 15)' },
  whatnot: { label: 'Whatnot', color: 'oklch(0.86 0.06 95)' },
});

/** "141.70" | 141.7 -> 14170 pence. Rejects anything that is not a finite number. */
function pence(v) {
  if (v == null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n)) throw new Error(`not an amount: ${String(v).slice(0, 30)}`);
  return Math.round(n * 100);
}
const pounds = (p) => p / 100;

/** True when the order was a sale (paid, not cancelled), refunded later or not. */
const isSale = (o) => o.status !== 'cancelled' && o.status !== 'pending';
/** True when the order still counts as a sale after refunds (something was kept). */
const counts = (o) => isSale(o) && o.total > 0;
/** Units still sold on the order (after refunds and cancellations). */
const units = (o) => (counts(o) ? o.lines.reduce((a, l) => a + Math.max(0, l.qty), 0) : 0);

/**
 * Fills the refund fields on an order from any connector or an older saved copy, so every order has
 * gross, refunds[] (summing to refunded) and fulfilled. A refund with no date is dated at the order's last
 * update. Returns the same object.
 */
function normalize(o) {
  if (!o || typeof o !== 'object') return o;
  o.refunded = Math.max(0, o.refunded || 0);
  if (!Number.isInteger(o.gross)) o.gross = o.status === 'cancelled' ? Math.max(0, (o.itemsGross || 0) - (o.discounts || 0) + (o.shipping || 0)) : (o.total || 0) + o.refunded;
  if (o.fulfilled !== true && o.fulfilled !== false) o.fulfilled = null;
  if (o.returnState === undefined) o.returnState = null;
  let list = Array.isArray(o.refunds) ? o.refunds.filter((r) => r && r.amount > 0) : [];
  const listed = list.reduce((a, r) => a + r.amount, 0);
  if (o.refunded > listed) {
    // The platform reports more refunded than it itemised: the rest is one refund on the last update.
    const full = o.status === 'refunded';
    // Which items: every unit on a full refund, else the units the platform no longer counts as kept.
    const already = new Map();
    for (const r of list) for (const x of r.lines || []) already.set(x.i, (already.get(x.i) || 0) + x.qty);
    const gone = o.lines.map((l, i) => ({ i, qty: Math.max(0, (full ? l.qtyOrdered || 0 : (l.qtyOrdered || 0) - Math.max(0, l.qty || 0)) - (already.get(i) || 0)), restocked: true })).filter((x) => x.qty > 0);
    list.push({ id: `${o.key}:rest`, at: o.updatedAt || o.createdAt, amount: o.refunded - listed, kind: o.fulfilled === false ? 'refund' : gone.length ? 'return' : 'refund', lines: gone.length ? gone : null });
  }
  list = list.map((r) => ({ ...r, at: Number.isFinite(r.at) && r.at > 0 ? r.at : o.updatedAt || o.createdAt }));
  list.sort((a, b) => a.at - b.at);
  o.refunds = list;
  return o;
}

/**
 * The money on one order, split into the sale (on the order's date) and each refund (on its own date).
 * cost(line) -> pence per unit or null; postage -> pence the seller pays to send one order.
 * {
 *   sale: { at, gross, fees, postage, cogs, missing, units }       (null when the order is not a sale)
 *   refunds: [{ at, amount, units, cogsBack, kind }]                (cogsBack: item cost recovered by restock)
 *   lostFees: { at, amount } | null                                 (fees kept on a cancelled order)
 *   profit                                                         (over the order's whole life)
 * }
 */
function economics(o, { cost = () => null, postage = 0 } = {}) {
  normalize(o);
  if (!isSale(o)) {
    // Not a sale. A payment fee the platform kept on a cancelled order is still a cost, on the order's date.
    const kept = o.status === 'cancelled' ? Math.max(0, o.fees || 0) : 0;
    return { sale: null, refunds: [], lostFees: kept ? { at: o.createdAt, amount: kept } : null, profit: -kept };
  }
  let cogs = 0, missing = 0, sold = 0;
  const unitCost = o.lines.map((l) => cost(l));
  o.lines.forEach((l, i) => {
    const q = Math.max(0, l.qtyOrdered || 0);
    sold += q;
    if (unitCost[i] == null) missing += q; else cogs += unitCost[i] * q;
  });
  // Postage was spent unless the whole order was refunded before it was sent.
  const neverSent = o.fulfilled === false && o.status === 'refunded';
  const post = neverSent ? 0 : Number.isInteger(postage) ? postage : 0;
  const sale = { at: o.createdAt, gross: o.gross, fees: o.fees || 0, postage: post, cogs, missing, units: sold };
  const refunds = o.refunds.map((r) => {
    let back = 0, n = 0;
    for (const x of r.lines || []) {
      const q = Math.max(0, x.qty || 0);
      n += q;
      if ((x.restocked || o.fulfilled === false) && unitCost[x.i] != null) back += unitCost[x.i] * q;
    }
    return { at: r.at, amount: r.amount, units: n, cogsBack: back, kind: r.kind || 'refund' };
  });
  const profit = sale.gross - sale.fees - sale.postage - sale.cogs - refunds.reduce((a, r) => a + r.amount - r.cogsBack, 0);
  return { sale, refunds, lostFees: null, profit };
}

module.exports = { PLATFORMS, pence, pounds, isSale, counts, units, normalize, economics };
