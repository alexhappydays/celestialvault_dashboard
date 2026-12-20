'use strict';
// Refunds, returns and cancellations: detected on every platform, dated when they happen, and carried
// through every figure (sales, profit, units, cost of goods, postage, fees) and the alerts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const shopify = require('../engine/connectors/shopify');
const ebay = require('../engine/connectors/ebay');
const tiktok = require('../engine/connectors/tiktok');
const { summarize } = require('../engine/metrics');
const { normalize, economics } = require('../engine/model');
const { Products } = require('../engine/products');
const { SalesEngine } = require('../engine/sync');
const { Store } = require('../engine/store');

const T = (s) => Date.parse(s);
const money = (a) => ({ shopMoney: { amount: a, currencyCode: 'GBP' } });

function shopifyNode(extra = {}) {
  return {
    id: 'gid://shopify/Order/1', name: '#CV2001', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-10T09:00:00Z', cancelledAt: null, test: false,
    displayFinancialStatus: 'PARTIALLY_REFUNDED', displayFulfillmentStatus: 'FULFILLED',
    currentTotalPriceSet: money('60.00'), totalPriceSet: money('100.00'), totalShippingPriceSet: money('0'), totalTaxSet: money('0'), totalRefundedSet: money('40.00'), currentTotalDiscountsSet: money('0'),
    lineItems: { nodes: [
      { id: 'gid://shopify/LineItem/11', sku: 'BOX', name: 'Booster Box', quantity: 1, currentQuantity: 1, variant: { id: 'gid://shopify/ProductVariant/5', sku: 'BOX' }, product: { id: 'gid://shopify/Product/9', title: 'Booster Box' }, originalUnitPriceSet: money('60.00') },
      { id: 'gid://shopify/LineItem/12', sku: 'ETB', name: 'Elite Trainer Box', quantity: 1, currentQuantity: 0, variant: { id: 'gid://shopify/ProductVariant/6', sku: 'ETB' }, product: { id: 'gid://shopify/Product/8', title: 'ETB' }, originalUnitPriceSet: money('40.00') },
    ] },
    transactions: [{ kind: 'SALE', status: 'SUCCESS', fees: [{ amount: { amount: '3.10' } }] }],
    refunds: [{ id: 'gid://shopify/Refund/77', createdAt: '2026-12-09T15:00:00Z', processedAt: '2026-12-09T15:00:00Z', return: { id: 'gid://shopify/Return/3' }, totalRefundedSet: money('40.00'),
      refundLineItems: { nodes: [{ quantity: 1, restocked: true, restockType: 'RETURN', lineItem: { id: 'gid://shopify/LineItem/12' } }] } }],
    ...extra,
  };
}

test('Shopify: each refund keeps its own date, amount, items and restock; fulfilment and open returns are read', () => {
  const o = shopify.mapOrder(shopifyNode(), 'x.myshopify.com');
  assert.equal(o.gross, 10000); assert.equal(o.total, 6000); assert.equal(o.refunded, 4000);
  assert.equal(o.fulfilled, true);
  assert.deepEqual(o.refunds, [{ id: 'shopify:77', at: T('2026-12-09T15:00:00Z'), amount: 4000, kind: 'return', lines: [{ i: 1, qty: 1, restocked: true }] }]);
  const r = shopify.mapOrder(shopifyNode({ returns: { nodes: [{ status: 'REQUESTED', createdAt: '2026-12-11T00:00:00Z' }] } }), 'x.myshopify.com');
  assert.equal(r.returnState, 'requested');
  assert.match(shopify.ordersQuery(true), /returns\(first: 10\)/);
  assert.doesNotMatch(shopify.ordersQuery(false), /returns\(/, 'returns are only asked for with the read_returns scope');
});

test('Shopify: a cancelled order is not a sale, but the payment fee Shopify kept is still a cost', () => {
  const o = shopify.mapOrder(shopifyNode({ cancelledAt: '2026-12-02T00:00:00Z', displayFinancialStatus: 'REFUNDED' }), 'x.myshopify.com');
  assert.equal(o.status, 'cancelled'); assert.equal(o.total, 0); assert.equal(o.fees, 310);
  const s = summarize([o], {});
  assert.equal(s.total.orders, 0); assert.equal(s.total.sales, 0); assert.equal(s.total.refunds, 0, 'a cancellation is not counted as a refund');
  assert.equal(s.total.fees, 310); assert.equal(s.total.profit, -310);
});

const A = (v) => ({ value: v, currency: 'GBP' });
function ebayOrder(extra = {}) {
  return {
    orderId: '12-0001', creationDate: '2026-12-01T10:00:00.000Z', lastModifiedDate: '2026-12-12T10:00:00.000Z',
    orderPaymentStatus: 'PARTIALLY_REFUNDED', orderFulfillmentStatus: 'FULFILLED', cancelStatus: { cancelState: 'NONE_REQUESTED' },
    pricingSummary: { priceSubtotal: A('50.00'), deliveryCost: A('0'), total: A('50.00') },
    paymentSummary: { refunds: [] },
    lineItems: [
      { lineItemId: 'a', legacyItemId: '111', title: 'Sleeves', quantity: 2, lineItemCost: A('20.00'), sku: 'SLV' },
      { lineItemId: 'b', legacyItemId: '222', title: 'Binder', quantity: 1, lineItemCost: A('30.00'), sku: 'BND', refunds: [{ amount: A('30.00'), refundDate: '2026-12-11T08:00:00.000Z', refundId: 'R9' }] },
    ],
    totalMarketplaceFee: A('6.00'),
    ...extra,
  };
}

test('eBay: refunds made on a single item (lineItems[].refunds) are counted, dated and take that item back', () => {
  const o = ebay.mapOrder(ebayOrder());
  assert.equal(o.refunded, 3000, 'item-level refunds used to be missed');
  assert.equal(o.status, 'partially_refunded'); assert.equal(o.total, 2000);
  assert.deepEqual(o.refunds, [{ id: 'ebay:R9', at: T('2026-12-11T08:00:00.000Z'), amount: 3000, kind: 'refund', lines: [{ i: 1, qty: 1, restocked: true }] }]);
  assert.equal(o.lines[1].qty, 0); assert.equal(o.lines[0].qty, 2);
  assert.equal(o.fulfilled, true);
  const both = ebay.mapOrder(ebayOrder({ paymentSummary: { refunds: [{ amount: A('5.00'), refundDate: '2026-12-12T08:00:00.000Z', refundStatus: 'REFUNDED', refundReferenceId: 'X1' }, { amount: A('2.00'), refundStatus: 'PENDING' }] } }));
  assert.equal(both.refunded, 3500, 'order-level and item-level together; a pending refund is not counted yet');
});

test('a refund counts on the day it was made, not the day of the order', () => {
  const o = ebay.mapOrder(ebayOrder());
  const nov = summarize([o], { from: T('2026-12-01T00:00:00Z'), to: T('2026-12-10T23:59:59Z') });
  assert.equal(nov.total.gross, 5000); assert.equal(nov.total.refunds, 0); assert.equal(nov.total.sales, 5000);
  const later = summarize([o], { from: T('2026-12-11T00:00:00Z'), to: T('2026-12-20T00:00:00Z') });
  assert.equal(later.total.orders, 0); assert.equal(later.total.gross, 0);
  assert.equal(later.total.refunds, 3000); assert.equal(later.total.sales, -3000, 'a period with only a refund nets negative');
  assert.equal(later.total.returnedUnits, 1); assert.equal(later.total.refundCount, 1);
  assert.equal(later.byDay.find((d) => d.day === '2026-12-11').refunds, 3000);
  const all = summarize([o], {});
  assert.equal(all.total.sales, o.total, 'over all time, net sales = what was kept');
});

test('profit follows the refund: cost of a returned item comes back, postage stays spent, fees stay with the platform', () => {
  const P = new Products();
  P.create({ name: 'Binder', sku: 'BND', cost: 1200 });
  P.create({ name: 'Sleeves', sku: 'SLV', cost: 300 });
  const o = ebay.mapOrder(ebayOrder());
  const s = summarize([o], { products: P, postage: { ebay: 250 } });
  assert.equal(s.total.cogs, 300 * 2 + 1200 - 1200, 'the binder came back');
  assert.equal(s.total.postage, 250, 'the parcel was sent');
  assert.equal(s.total.profit, (5000 - 3000) - 600 - 250 - (600 + 1200 - 1200));
  const E = economics(o, { cost: (l) => P.costFor('ebay', l), postage: 250 });
  assert.equal(E.profit, s.total.profit, 'the order sheet and the dashboard agree');
});

test('a full refund before dispatch costs no postage and returns every unit to stock', () => {
  const o = ebay.mapOrder(ebayOrder({ orderPaymentStatus: 'FULLY_REFUNDED', orderFulfillmentStatus: 'NOT_STARTED', lineItems: ebayOrder().lineItems.map((l) => ({ ...l, refunds: [] })), paymentSummary: { refunds: [{ amount: A('50.00'), refundDate: '2026-12-02T08:00:00.000Z', refundStatus: 'REFUNDED', refundId: 'F1' }] } }));
  assert.equal(o.status, 'refunded'); assert.equal(o.fulfilled, false);
  const P = new Products(); P.create({ name: 'Binder', sku: 'BND', cost: 1200 }); P.create({ name: 'Sleeves', sku: 'SLV', cost: 300 });
  const s = summarize([o], { products: P, postage: { ebay: 250 } });
  assert.equal(s.total.postage, 0); assert.equal(s.total.cogs, 0); assert.equal(s.total.returnedUnits, 3);
  assert.equal(s.total.profit, -600, 'only the fee is lost');
});

test('older saved orders gain refund fields without changing their totals', () => {
  const old = { key: 'shopify:9', platform: 'shopify', createdAt: T('2026-11-01T00:00:00Z'), updatedAt: T('2026-11-05T00:00:00Z'), status: 'partially_refunded', total: 7000, refunded: 3000, fees: 0,
    lines: [{ sku: 'A', title: 'A', qty: 1, qtyOrdered: 1, unitPrice: 7000 }, { sku: 'B', title: 'B', qty: 0, qtyOrdered: 1, unitPrice: 3000 }] };
  normalize(old);
  assert.equal(old.gross, 10000);
  assert.deepEqual(old.refunds.map((r) => [r.at, r.amount, r.lines]), [[T('2026-11-05T00:00:00Z'), 3000, [{ i: 1, qty: 1, restocked: true }]]]);
  normalize(old);
  assert.equal(old.refunds.length, 1, 'normalising twice adds nothing');
});

test('TikTok: returns give refund dates and open returns; without the returns permission they are skipped for a day', async () => {
  const r = tiktok.mapReturn({ return_id: 'R1', order_id: '578', return_status: 'RETURN_OR_REFUND_REQUEST_COMPLETE', return_type: 'RETURN_AND_REFUND', update_time: 1797500000, refund_amount: { refund_total: '25.00' }, return_line_items: [{ sku_id: 's1' }] });
  assert.equal(r.done, true); assert.equal(r.amount, 2500); assert.equal(r.at, 1797500000 * 1000);
  assert.equal(tiktok.mapReturn({ return_status: 'AWAITING_BUYER_SHIP' }).state, 'open');
  assert.equal(tiktok.mapReturn({ return_status: 'RETURN_OR_REFUND_REQUEST_PENDING' }).state, 'requested');
  assert.equal(tiktok.mapReturn({ return_status: 'REFUND_OR_RETURN_REQUEST_REJECT' }).state, 'declined');
  const raw = { id: '578', status: 'DELIVERED', create_time: 1797000000, update_time: 1797500000, payment: { original_total_product_price: '50.00', currency: 'GBP' },
    line_items: [{ sku_id: 's1', product_id: 'p1', product_name: 'Box', original_price: '25.00' }, { sku_id: 's2', product_id: 'p2', product_name: 'ETB', original_price: '25.00' }] };
  const o = tiktok.mapOrder(raw, null, [r, tiktok.mapReturn({ return_id: 'R2', order_id: '578', return_status: 'AWAITING_BUYER_SHIP', update_time: 1797600000 })]);
  assert.equal(o.refunded, 2500); assert.equal(o.status, 'partially_refunded'); assert.equal(o.returnState, 'open');
  assert.deepEqual(o.refunds[0].lines, [{ i: 0, qty: 1, restocked: true }]);
  assert.equal(o.lines[0].qty, 0); assert.equal(o.fulfilled, true);

  let cache = {}, now = T('2026-12-19T12:00:00Z');
  const calls = [];
  const c = new tiktok.Tiktok({ cfg: () => ({ appKey: '6abc123def', serviceId: '7312345678901234567', shopCipher: 'GCP' }), secret: (n) => ({ tiktokAppSecret: 'x'.repeat(32), tiktokRefreshToken: 'rt' })[n], setSecret: () => {}, saveCfg: () => {},
    cache: { load: () => cache, save: (x) => { cache = x; } }, now: () => now,
    http: async (url) => { calls.push(url); if (/token\/refresh/.test(url)) return { code: 0, data: { access_token: 'at', access_token_expire_in: 1898000000 } }; if (/returns\/search/.test(url)) return { code: 105005, message: 'Access denied: no permission for this scope' }; return { code: 0, data: { orders: [] } }; } });
  await c.orders(null);
  assert.ok(cache.returnsOffAt, 'remembered'); assert.equal(calls.filter((u) => /returns/.test(u)).length, 1);
  await c.orders(now - 1000);
  assert.equal(calls.filter((u) => /returns/.test(u)).length, 1, 'not asked again within a day');
});

function engine({ refunds = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cvr-'));
  let next = [], now = T('2026-12-19T12:00:00Z');
  const notes = [], events = [];
  const conn = { configured: () => true, orders: async () => next.map((x) => JSON.parse(JSON.stringify(x))) };
  const off = { configured: () => false };
  const e = new SalesEngine({ connectors: { shopify: off, ebay: conn, tiktok: off, whatnot: off }, store: new Store(dir), settings: () => ({ alerts: { refunds } }), secret: () => '', http: async () => ({}),
    notify: (o, t) => notes.push(t.title), emit: (type, d) => events.push([type, d]), now: () => now });
  return { e, set: (xs) => { next = xs; }, notes, events, tick: (ms) => { now += ms; }, get now() { return now; } };
}
const fresh = (over = {}) => ebay.mapOrder(ebayOrder({ creationDate: '2026-12-19T11:30:00.000Z', lastModifiedDate: '2026-12-19T11:30:00.000Z', orderPaymentStatus: 'PAID', lineItems: ebayOrder().lineItems.map((l) => ({ ...l, refunds: [] })), ...over }));

test('sync spots each change once: unpaid then paid is one sale; a refund, a return request and a cancellation each alert once', async () => {
  const r = engine();
  r.set([]); await r.e.sync('ebay');                                     // backfill: nothing yet
  const unpaid = { ...fresh(), status: 'pending' };
  r.set([unpaid]); r.tick(60e3); await r.e.sync('ebay');
  assert.deepEqual(r.notes, [], 'an unpaid order is not a sale yet');
  r.set([fresh()]); r.tick(60e3); await r.e.sync('ebay');
  assert.deepEqual(r.notes, ['New sale · eBay · £50.00']);
  r.set([fresh()]); r.tick(60e3); await r.e.sync('ebay');
  assert.equal(r.notes.length, 1, 'no repeat');

  const refunded = ebay.mapOrder(ebayOrder({ creationDate: '2026-12-19T11:30:00.000Z', lineItems: [ebayOrder().lineItems[0], { ...ebayOrder().lineItems[1], refunds: [{ amount: A('30.00'), refundDate: new Date(r.now).toISOString(), refundId: 'Q1' }] }] }));
  r.set([refunded]); r.tick(60e3); await r.e.sync('ebay');
  assert.equal(r.notes[1], 'Refund · eBay · −£30.00');
  // The platform re-itemises the same money under another id: no second alert.
  r.set([{ ...refunded, refunds: [{ ...refunded.refunds[0], id: 'ebay:other' }] }]); r.tick(60e3); await r.e.sync('ebay');
  assert.equal(r.notes.length, 2);

  r.set([{ ...refunded, returnState: 'requested' }]); r.tick(60e3); await r.e.sync('ebay');
  assert.equal(r.notes[2], 'Return requested · eBay');
  r.set([{ ...refunded, status: 'cancelled', total: 0 }]); r.tick(60e3); await r.e.sync('ebay');
  assert.equal(r.notes[3], 'Order cancelled · eBay · £50.00');
  assert.deepEqual(r.e.feed.map((f) => f.kind), ['sale', 'refund', 'return', 'cancel']);
  assert.ok(r.events.some(([t, d]) => t === 'order-event' && d.kind === 'refund' && d.total === 3000));
});

test('refund alerts can be turned off: the feed still records them, nothing pops up', async () => {
  const r = engine({ refunds: false });
  r.set([fresh()]); await r.e.sync('ebay');                             // backfill
  const refunded = ebay.mapOrder(ebayOrder({ creationDate: '2026-12-19T11:30:00.000Z', lineItems: [ebayOrder().lineItems[0], { ...ebayOrder().lineItems[1], refunds: [{ amount: A('30.00'), refundDate: new Date(r.now).toISOString(), refundId: 'Q1' }] }] }));
  r.set([refunded]); r.tick(60e3); await r.e.sync('ebay');
  assert.deepEqual(r.notes, []);
  assert.equal(r.e.feed.at(-1).kind, 'refund');
});

test('an old refund found on the first load or long after it happened never alerts', async () => {
  const r = engine();
  r.set([ebay.mapOrder(ebayOrder())]); await r.e.sync('ebay');
  assert.deepEqual(r.notes, []);
  const o = ebay.mapOrder(ebayOrder({ orderId: '12-0002' }));
  r.set([o]); r.tick(60e3); await r.e.sync('ebay');                     // an order from 1 Dec with a refund on 11 Dec
  assert.deepEqual(r.notes, []);
});

test('CSV export: one row per order with the money split; formulas in text are neutralised', () => {
  const { ordersCsv } = require('../engine/export');
  const o = ebay.mapOrder(ebayOrder());
  o.lines[0].title = '=HYPERLINK("http://x")';
  o.econ = { gross: 5000, fees: 600, postage: 250, cogs: 600, profit: 550 };
  const csv = ordersCsv([o]);
  assert.ok(csv.startsWith('\uFEFFOrder,Platform,'));
  const row = csv.split('\r\n')[1];
  assert.match(row, /^12-0001,eBay,/);
  assert.match(row, /,50,30,20,6,2\.5,6,5\.5,/);
  assert.match(row, /"'=HYPERLINK\(""http:\/\/x""\) x2; Binder"/);
});
