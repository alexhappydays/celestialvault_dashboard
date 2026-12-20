'use strict';
// Totals for a date range, overall and per platform, in pence, with days in UK time (Europe/London).
//
// A sale counts on the day it was placed; each refund counts on the day it was made. So:
// gross     what buyers paid for orders placed in the range (incl. postage they paid), before refunds
// refunds   money refunded in the range (on any order, old or new)
// sales     gross - refunds: net sales
// orders    orders placed in the range (not cancelled or unpaid)
// units     units sold in the range;  returnedUnits  units refunded in the range
// fees      platform and payment fees on orders placed in the range (platforms keep most of them on refunds)
// postage   your postage cost per order placed (not for an order refunded before it was sent)
// cogs      item cost x units sold, less the cost of units that came back (restocked) in the range
// profit    sales - fees - postage - cogs
const { PLATFORMS, economics } = require('./model');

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

const blank = () => ({ gross: 0, refunds: 0, sales: 0, orders: 0, units: 0, returnedUnits: 0, refundCount: 0, fees: 0, postage: 0, cogs: 0, profit: 0, refunded: 0, missingCost: 0, shippingCharged: 0, feesPending: 0, openReturns: 0 });

/**
 * orders: Order[]; products: Products (costFor, groupFor); postage: { platform: pence per order }.
 * Returns { total, byPlatform, byDay: [{ day, sales: { platform: pence }, refunds, profit, orders }], topProducts, heat }.
 */
function summarize(orders, { from = 0, to = Infinity, products = null, postage = {} } = {}) {
  const total = blank(), byPlatform = {}, days = new Map(), top = new Map();
  const heat = Array.from({ length: 4 }, () => Array(7).fill(0));   // sales by part of day x weekday
  for (const p of Object.keys(PLATFORMS)) byPlatform[p] = blank();
  const inRange = (t) => t >= from && t <= to;
  const dayOf = (t) => { const k = ukDay(t); let d = days.get(k); if (!d) { d = { day: k, sales: {}, refunds: 0, profit: 0, orders: 0 }; days.set(k, d); } return d; };
  for (const o of orders) {
    const cost = (l) => (products ? products.costFor(o.platform, l) : null);
    const E = economics(o, { cost, postage: postage[o.platform] });
    const P = byPlatform[o.platform] || (byPlatform[o.platform] = blank());
    const add = (k, v) => { total[k] += v; P[k] += v; };
    if (!E.sale) {
      if (E.lostFees && inRange(E.lostFees.at)) { add('fees', E.lostFees.amount); add('profit', -E.lostFees.amount); dayOf(E.lostFees.at).profit -= E.lostFees.amount; }
      continue;
    }
    if (inRange(E.sale.at)) {
      const s = E.sale;
      add('gross', s.gross); add('orders', 1); add('units', s.units); add('fees', s.fees); add('postage', s.postage); add('cogs', s.cogs); add('missingCost', s.missing); add('shippingCharged', o.shipping || 0);
      if (o.feesPending) add('feesPending', 1);
      if (o.returnState === 'requested' || o.returnState === 'open') add('openReturns', 1);
      const net = s.gross - s.fees - s.postage - s.cogs;
      add('profit', net);
      const d = dayOf(s.at);
      d.sales[o.platform] = (d.sales[o.platform] || 0) + s.gross; d.orders++; d.profit += net;
      const sl = ukSlot(s.at); heat[sl.part][sl.wd] += s.gross;
      o.lines.forEach((l) => {
        const q = Math.max(0, l.qtyOrdered || 0);
        if (!q) return;
        const g = products ? products.groupFor(`${o.platform}:${l.variantRef || l.productRef}`, l.sku) : null;
        const key = g ? `g:${g.id}` : `${o.platform}:${l.sku || l.title}`;
        const t = top.get(key) || { key, name: g ? g.name : l.title, sku: g ? g.sku : l.sku, units: 0, returned: 0, revenue: 0, platforms: new Set() };
        const kept = Math.max(0, Math.min(q, l.qty ?? q));
        t.units += q; t.returned += q - kept; t.revenue += l.unitPrice * kept; t.platforms.add(o.platform);
        top.set(key, t);
      });
    }
    for (const r of E.refunds) {
      if (!inRange(r.at)) continue;
      add('refunds', r.amount); add('refunded', r.amount); add('refundCount', 1); add('returnedUnits', r.units); add('cogs', -r.cogsBack);
      add('profit', -(r.amount - r.cogsBack));
      const d = dayOf(r.at);
      d.refunds += r.amount; d.profit -= r.amount - r.cogsBack;
    }
  }
  for (const r of [total, ...Object.values(byPlatform)]) r.sales = r.gross - r.refunds;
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
    out.push(map.get(day) || { day, sales: {}, refunds: 0, profit: 0, orders: 0 });
  }
  return out;
}

module.exports = { summarize, range, ukDay, ukDayStart, ukSlot, TZ };
