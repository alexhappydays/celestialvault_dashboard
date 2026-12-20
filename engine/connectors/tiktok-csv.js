'use strict';
// TikTok Shop orders from the Seller Center export (Orders › Export › CSV), for shops without Partner
// Center API access. One row per product line; order-level columns repeat on each row. Columns are found
// by name (case, spacing and "#" ignored), so a reordered or extended export still reads. Buyer columns
// (name, phone, address, username, message) are never read.
//
// The export has no fees, so fees are estimated with the seller's rates: UK default 9% commission on
// items after the seller's discount plus buyer-paid postage, and £0.50 per self-shipped order.
const { pence } = require('../model');

const DEFAULT_RATES = { commission: 9, fixed: 0.5 };
const MAX_BYTES = 30 * 1024 * 1024;

/** RFC 4180 CSV (quotes, doubled quotes, newlines in quotes, BOM, CRLF). */
function parseCsv(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const norm = (h) => String(h || '').toLowerCase().replace(/[#()]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const COLS = {
  id: ['order id'], status: ['order status'], substatus: ['order substatus'],
  skuId: ['sku id'], sellerSku: ['seller sku'], product: ['product name'], variation: ['variation'],
  qty: ['quantity'], returnedQty: ['sku quantity of return'],
  unitOriginal: ['sku unit original price'], subtotalBefore: ['sku subtotal before discount'],
  sellerDiscount: ['sku seller discount'], subtotalAfter: ['sku subtotal after discount'],
  shipOriginal: ['original shipping fee'], shipSellerDiscount: ['shipping fee seller discount'], shipAfter: ['shipping fee after discount'],
  refund: ['order refund amount'], created: ['created time'], paid: ['paid time'], cancelled: ['cancelled time'],
  fulfilment: ['fulfillment type', 'fulfilment type'],
  shipped: ['shipped time'], delivered: ['delivered time'],
};
const money = (v) => {
  const m = String(v ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? pence(m[0]) : 0;
};
/** "19/12/2026 14:05:09" (UK export) or ISO -> ms, read as UK local time. */
function ukTime(v) {
  const s = String(v || '').trim();
  if (!s) return 0;
  let y, mo, d, h = 0, mi = 0, se = 0;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) [, d, mo, y, h = 0, mi = 0, se = 0] = m;
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/))) [, y, mo, d, h = 0, mi = 0, se = 0] = m;
  else return Date.parse(s) || 0;
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  // Europe/London offset at that moment (0 or 1 hour).
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
  const lh = Number(parts.find((p) => p.type === 'hour').value);
  const off = ((lh - new Date(guess).getUTCHours()) + 24) % 24;
  return guess - off * 3600e3;
}

function estimateFees(base, rates = DEFAULT_RATES) {
  if (base <= 0) return 0;
  const r = { ...DEFAULT_RATES, ...rates };
  return Math.round(base * (Number(r.commission) / 100) + Number(r.fixed) * 100);
}

/** CSV text -> { orders, rows, skipped, columns }. Throws if it is not a TikTok order export. */
function importTiktokCsv(text, { rates } = {}) {
  if (Buffer.byteLength(String(text)) > MAX_BYTES) throw new Error('That file is too large to be an order export (over 30 MB).');
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('The file is empty.');
  const head = rows[0].map(norm);
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex((h) => names.includes(h));
  if (idx.id < 0 || idx.status < 0 || idx.created < 0 || (idx.subtotalAfter < 0 && idx.subtotalBefore < 0)) {
    throw new Error('This is not a TikTok Shop order export: it needs the Order ID, Order Status, Created Time and SKU price columns. In Seller Center use Orders › Export and choose CSV.');
  }
  const get = (r, k) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
  const byId = new Map();
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const id = get(r, 'id').replace(/^'/, '');
    if (!/^\d{6,25}$/.test(id)) { skipped++; continue; }       // TikTok puts a description row under the header
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(r);
  }
  const orders = [];
  for (const [id, rs] of byId) {
    const first = rs[0];
    const status = get(first, 'status').toLowerCase();
    const cancelled = /cancel/.test(status) || !!get(first, 'cancelled');
    const unpaid = /unpaid|awaiting payment/.test(status);
    const lines = new Map();
    const returnedBy = new Map();
    let itemsGross = 0, discounts = 0;
    for (const r of rs) {
      const qty = Number(get(r, 'qty')) || 0;
      const returned = Number(get(r, 'returnedQty')) || 0;
      const before = idx.subtotalBefore >= 0 ? money(get(r, 'subtotalBefore')) : money(get(r, 'subtotalAfter')) + money(get(r, 'sellerDiscount'));
      itemsGross += before; discounts += money(get(r, 'sellerDiscount'));
      const k = get(r, 'skuId') || get(r, 'product');
      const variation = get(r, 'variation');
      const x = lines.get(k) || { sku: get(r, 'sellerSku') || null, title: `${get(r, 'product')}${variation && variation !== 'Default' ? ` · ${variation}` : ''}`.slice(0, 200), productRef: null, variantRef: get(r, 'skuId') || null, qty: 0, qtyOrdered: 0, unitPrice: money(get(r, 'unitOriginal')) || (qty ? Math.round(before / qty) : 0) };
      x.qtyOrdered += qty; x.qty += cancelled ? 0 : Math.max(0, qty - returned);
      if (returned > 0) returnedBy.set(k, (returnedBy.get(k) || 0) + Math.min(qty, returned));
      lines.set(k, x);
    }
    const shipping = money(get(first, 'shipOriginal') || get(first, 'shipAfter'));
    discounts += money(get(first, 'shipSellerDiscount'));
    const gross = Math.max(0, itemsGross - discounts + shipping);
    const refunded = Math.min(gross, money(get(first, 'refund')));
    const st = cancelled ? 'cancelled' : unpaid ? 'pending' : refunded >= gross && gross > 0 ? 'refunded' : refunded > 0 ? 'partially_refunded' : 'paid';
    const createdAt = ukTime(get(first, 'created'));
    const kept = st === 'cancelled' ? 0 : gross - refunded;
    const shippedAt = ukTime(get(first, 'shipped')), deliveredAt = ukTime(get(first, 'delivered'));
    const fulfilled = shippedAt || deliveredAt || /shipped|transit|delivered|completed/.test(status) ? true : /awaiting|to ship|unpaid/.test(status) ? false : null;
    const keys = [...lines.keys()];
    // The export has no refund date: the refund is dated at delivery (a return follows it), else at the order.
    const refunds = refunded > 0 && st !== 'cancelled' ? [{ id: `tiktok:${id}:csv`, at: Math.max(createdAt, deliveredAt || shippedAt || 0), amount: refunded, kind: returnedBy.size ? 'return' : 'refund',
      lines: returnedBy.size ? [...returnedBy].map(([k, q]) => ({ i: keys.indexOf(k), qty: q, restocked: true })) : st === 'refunded' ? keys.map((k, i) => ({ i, qty: lines.get(k).qtyOrdered, restocked: true })) : null }] : [];
    orders.push({
      key: `tiktok:${id}`, platform: 'tiktok', id, number: id, createdAt, updatedAt: createdAt,
      status: st, currency: 'GBP', itemsGross, discounts, shipping, tax: 0, gross, total: kept, refunded, refunds, fulfilled, returnState: null,
      fees: st === 'cancelled' || st === 'pending' ? 0 : estimateFees(kept, rates), feesEstimated: true, source: 'csv',   // TikTok returns its commission on refunded items
      lines: [...lines.values()],
      url: `https://seller-uk.tiktok.com/order/detail?order_no=${encodeURIComponent(id)}`,
    });
  }
  if (!orders.length) throw new Error('No orders were found in that file.');
  return { orders, rows: rows.length - 1, skipped };
}

module.exports = { importTiktokCsv, parseCsv, ukTime, estimateFees, DEFAULT_RATES };
