'use strict';
// Totals for a date range, overall and per platform, in pence, with days in UK time (Europe/London).
//
// sales    what buyers paid and kept: order totals after refunds and cancellations (incl. postage charged)
// orders   orders that still count (not cancelled, not fully refunded)
// units    items still sold
// fees     platform and payment fees on every order in the range, including refunded ones (Shopify, eBay
//          and others keep their fees on refunds)
// postage  your postage cost: the per-order amount set for the platform x orders that count
// cogs     item cost x units, where you entered a cost; units without a cost are counted in missingCost
// profit   sales - fees - postage - cogs
const { PLATFORMS, counts, units } = require('./model');

const TZ = 'Europe/London';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const ukDay = (t) => dayFmt.format(new Date(t));
const whenFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
const WEEK = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
/** UK weekday (Mon = 0) and part of the day (0: 00–08, 1: 08–12, 2: 12–17, 3: 17–24) of t. */
function ukSlot(t) {
  const parts = whenFmt.formatToParts(new Date(t));
  const wd = WEEK[parts.find((p) => p.type === 'weekday').value];
  const h = Number(parts.find((p) => p.type === 'hour').value);
  return { wd, part: h < 8 ? 0 : h < 12 ? 1 : h < 17 ? 2 : 3 };
}

/** Start of the UK day containing t (ms). */
function ukDayStart(t) {
  const day = ukDay(t);
  // Try UTC midnight, then shift by the UK offset at that time (0 or 1 hour).
  const utc = Date.parse(`${day}T00:00:00Z`);
  for (const off of [0, -3600e3, 3600e3]) if (ukDay(utc + off) === day && ukDay(utc + off - 1) !== day) return utc + off;
  return utc;
}
/** Named ranges in UK time: today, 7d, 30d, mtd, ytd, all. Returns { from, to } in ms. */
function range(name, now = Date.now()) {
  const today = ukDayStart(now), D = 86400e3;
  const [y, m] = ukDay(now).split('-').map(Number);
  const ukDateStart = (s) => ukDayStart(Date.parse(`${s}T12:00:00Z`));
  switch (name) {
    case 'today': return { from: today, to: now };
    case 'yesterday': return { from: ukDayStart(today - 1), to: today - 1 };
    case '7d': return { from: ukDayStart(today - 6 * D + 12 * 3600e3), to: now };
    case '30d': return { from: ukDayStart(today - 29 * D + 12 * 3600e3), to: now };
    case 'mtd': return { from: ukDateStart(`${y}-${String(m).padStart(2, '0')}-01`), to: now };
    case 'ytd': return { from: ukDateStart(`${y}-01-01`), to: now };
    default: return { from: 0, to: now };
  }
}

const blank = () => ({ sales: 0, orders: 0, units: 0, fees: 0, postage: 0, cogs: 0, profit: 0, refunded: 0, missingCost: 0, shippingCharged: 0, feesPending: 0 });

/**
 * orders: Order[]; products: Products (costFor); postage: { platform: pence per order }.
 * Returns { total, byPlatform, byDay: [{ day, sales: { platform: pence }, profit }], topProducts }.
 */
function summarize(orders, { from = 0, to = Infinity, products = null, postage = {} } = {}) {
  const total = blank(), byPlatform = {}, days = new Map(), top = new Map();
  const heat = Array.from({ length: 4 }, () => Array(7).fill(0));   // sales by part of day x weekday
  for (const p of Object.keys(PLATFORMS)) byPlatform[p] = blank();
  for (const o of orders) {
    if (!(o.createdAt >= from && o.createdAt <= to)) continue;
    const P = byPlatform[o.platform] || (byPlatform[o.platform] = blank());
    const rows = [total, P];
    const add = (k, v) => { for (const r of rows) r[k] += v; };
    add('fees', o.fees || 0);
    add('refunded', o.refunded || 0);
    let profit = -(o.fees || 0);
    if (counts(o)) {
      const post = Number.isInteger(postage[o.platform]) ? postage[o.platform] : 0;
      let cogs = 0, missing = 0;
      for (const l of o.lines) {
        const q = Math.max(0, l.qty);
        if (!q) continue;
        const c = products ? products.costFor(o.platform, l) : null;
        if (c == null) missing += q; else cogs += c * q;
        const g = products ? products.groupFor(`${o.platform}:${l.variantRef || l.productRef}`, l.sku) : null;
        const key = g ? `g:${g.id}` : `${o.platform}:${l.sku || l.title}`;
        const t = top.get(key) || { key, name: g ? g.name : l.title, sku: g ? g.sku : l.sku, units: 0, revenue: 0, platforms: new Set() };
        t.units += q; t.revenue += l.unitPrice * q; t.platforms.add(o.platform);
        top.set(key, t);
      }
      add('sales', o.total); add('orders', 1); add('units', units(o)); add('postage', post); add('cogs', cogs); add('missingCost', missing); add('shippingCharged', o.shipping || 0); if (o.feesPending) add('feesPending', 1);
      profit += o.total - post - cogs;
    }
    for (const r of rows) r.profit += profit;
    const day = ukDay(o.createdAt);
    const d = days.get(day) || { day, sales: {}, profit: 0, orders: 0 };
    if (counts(o)) { d.sales[o.platform] = (d.sales[o.platform] || 0) + o.total; d.orders++; const sl = ukSlot(o.createdAt); heat[sl.part][sl.wd] += o.total; }
    d.profit += profit;
    days.set(day, d);
  }
  const topProducts = [...top.values()].map((t) => ({ ...t, platforms: [...t.platforms] })).sort((a, b) => b.revenue - a.revenue).slice(0, 12);
  return { total, byPlatform, byDay: fillDays([...days.values()], from, to), topProducts, heat };
}
/** Every UK day in the range appears once (zero days included) so charts are continuous. */
function fillDays(days, from, to) {
  if (!days.length && !Number.isFinite(from)) return [];
  const map = new Map(days.map((d) => [d.day, d]));
  const first = from > 0 ? ukDay(from) : days.map((d) => d.day).sort()[0];
  const last = ukDay(Number.isFinite(to) ? to : Date.now());
  if (!first) return [];
  const out = [];
  for (let t = Date.parse(`${first}T12:00:00Z`), n = 0; n < 4000; t += 86400e3, n++) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day > last) break;
    out.push(map.get(day) || { day, sales: {}, profit: 0, orders: 0 });
  }
  return out;
}

module.exports = { summarize, range, ukDay, ukDayStart, ukSlot, TZ };
