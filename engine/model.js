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
//   total        what the buyer paid after refunds and cancellations (the sale that counts)
//   refunded     amount refunded
//   fees         platform and payment fees charged on the order (kept by the platform even after a refund)
//   lines: [{ sku, title, productRef, variantRef, qty (after refunds), qtyOrdered, unitPrice }]
//   url          the order's page on the platform, if known
// }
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

/** True when the order still counts as a sale (something was kept). */
const counts = (o) => o.status !== 'cancelled' && o.status !== 'pending' && o.total > 0;
/** Units still sold on the order (after refunds and cancellations). */
const units = (o) => (counts(o) ? o.lines.reduce((a, l) => a + Math.max(0, l.qty), 0) : 0);

module.exports = { PLATFORMS, pence, pounds, counts, units };
