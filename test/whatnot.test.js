'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Whatnot, mapOrder, estimateFees, TOKEN_RE } = require('../engine/connectors/whatnot');
const { summarize } = require('../engine/metrics');

const M = (v) => ({ amount: String(v), currency: 'GBP' });
const order = (over = {}) => ({
  id: '1485136575', url: 'https://www.whatnot.com/dashboard/orders/H9HZSP', status: 'completed', show_id: 's1', transaction_type: 'auction',
  buyer: { id: 'b', username: 'collector99', display_name: 'Private' },
  amounts: { subtotal: M('50'), shipping: M('15'), tax: M('0'), applied_discount: null, total: M('65') },
  created_at: '2026-12-18T19:00:00.000Z', updated_at: '2026-12-18T19:05:00.000Z', cancelled_at: null, ...over,
});
const item = { id: 'i1', order_id: '1485136575', product_id: '645510725', variant_id: null, purchased_item: { title: 'Pokemon 151 Booster Bundle', sku: 'CV-EN-151-BB', description: 'x' }, quantity: 1, unit_price: M('50') };

test("Whatnot fees match Whatnot's own UK example: £50 item, £65 order -> £6.18", () => {
  const f = estimateFees({ subtotal: 5000, total: 6500 });
  assert.ok(Math.abs(f - 618) <= 1, `got ${f}`);
  assert.equal(estimateFees({ subtotal: 5000, total: 6500 }, { vat: false }), Math.round(333.5 + 157.3 + 25));
  assert.equal(estimateFees({ subtotal: 0, total: 0 }), 0);
});

test('Whatnot order maps: sale = items − seller discount + postage; tax left out; buyer dropped; fees estimated', () => {
  const o = mapOrder(order({ amounts: { subtotal: M('50'), shipping: M('15'), tax: M('3.10'), applied_discount: M('5'), total: M('63.10') } }), [item]);
  assert.equal(o.total, 5000 - 500 + 1500); assert.equal(o.status, 'paid'); assert.equal(o.feesEstimated, true);
  assert.deepEqual(o.lines, [{ sku: 'CV-EN-151-BB', title: 'Pokemon 151 Booster Bundle', productRef: '645510725', variantRef: '645510725', qty: 1, qtyOrdered: 1, unitPrice: 5000 }]);
  assert.doesNotMatch(JSON.stringify(o), /collector99|Private/);
  assert.equal(mapOrder(order({ status: 'pending_fulfillment' }), [item]).status, 'paid');
  const failed = mapOrder(order({ status: 'failed' }), []);
  assert.equal(failed.status, 'cancelled'); assert.equal(failed.total, 0); assert.equal(failed.fees, 0);
  const cancelled = mapOrder(order({ cancelled_at: '2026-12-18T20:00:00Z', status: 'cancelled' }), [item]);
  assert.equal(cancelled.total, 0); assert.equal(cancelled.lines[0].qty, 0);
  assert.equal(mapOrder(order({ url: 'https://evil.example/x' })).url, null);
  const s = summarize([mapOrder(order(), [item]), failed, cancelled], {});
  assert.equal(s.total.orders, 1); assert.equal(s.total.sales, 6500);
});

function rig(pages, itemsBy = {}) {
  let cache = {}; const calls = [];
  const http = async (url, o) => {
    calls.push({ url, o });
    const u = new URL(url);
    const m = u.pathname.match(/\/orders\/([^/]+)\/items$/);
    if (m) return { data: itemsBy[m[1]] || [], next_cursor: null };
    if (u.pathname.endsWith('/orders')) { const c = u.searchParams.get('cursor') || ''; return pages[c]; }
    throw new Error(url);
  };
  const c = new Whatnot({ cfg: () => ({}), secret: () => 'wn_pat_tk_abcdefghij123', cache: { load: () => JSON.parse(JSON.stringify(cache)), save: (x) => { cache = x; } }, http, sleep: async () => {} });
  return { c, calls, get cache() { return cache; } };
}

test('Whatnot paging: newest first, items fetched once per order, later syncs stop two weeks before the last one', async () => {
  const o1 = order({ id: '3', created_at: '2026-12-18T10:00:00Z' }), o2 = order({ id: '2', created_at: '2026-12-01T10:00:00Z' }), o3 = order({ id: '1', created_at: '2026-10-01T10:00:00Z' });
  const r = rig({ '': { data: [o1, o2], next_cursor: 'c2' }, c2: { data: [o3], next_cursor: null } }, { 3: [item], 2: [item], 1: [item] });
  const all = await r.c.orders(null);
  assert.equal(all.length, 3);
  assert.equal(r.calls[0].url, 'https://api.whatnot.com/seller-api/rest/v2/orders?limit=50&reverse=true');
  assert.equal(r.calls[0].o.headers.Authorization, 'Bearer wn_pat_tk_abcdefghij123');
  assert.equal(r.calls.filter((c) => /\/items/.test(c.url)).length, 3);
  const before = r.calls.length;
  const again = await r.c.orders(Date.parse('2026-12-19T12:00:00Z'));
  assert.deepEqual(again.map((o) => o.id), ['3'], 'stops at orders older than two weeks before the last sync');
  assert.equal(r.calls.length - before, 1, 'one page, no item calls: items are cached');
  assert.equal(r.cache.items['3'][0].purchased_item.title, 'Pokemon 151 Booster Bundle');
});

test('Whatnot errors: an expired token says what to do', async () => {
  const c = new Whatnot({ cfg: () => ({}), secret: () => 'wn_pat_tk_x', cache: { load: () => ({}), save: () => {} }, http: async () => { throw Object.assign(new Error('HTTP 401'), { status: 401 }); }, sleep: async () => {} });
  await assert.rejects(c.orders(null), /expired or been deleted/);
  assert.ok(TOKEN_RE.test('wn_pat_tk_AbC123def456')); assert.ok(!TOKEN_RE.test('wn_access_tk_abc'));
});
