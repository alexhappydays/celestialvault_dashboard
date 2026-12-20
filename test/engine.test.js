'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mapOrder, shopDomain, Shopify } = require('../engine/connectors/shopify');
const { summarize, range, ukDay, ukDayStart } = require('../engine/metrics');
const { Products, similarity } = require('../engine/products');
const { SalesEngine } = require('../engine/sync');
const { Store } = require('../engine/store');
const { makeHttp } = require('../engine/http');
const { saleText, sendPhone, DISCORD_RE } = require('../engine/alerts');
const { pence } = require('../engine/model');

const FIX = require('./fixtures/shopify-orders.json').orders.nodes;
const ORDERS = FIX.map((n) => mapOrder(n, 'qwnmi0-90.myshopify.com'));

test('Shopify orders map to the right statuses, totals, fees and units (real store data)', () => {
  const by = Object.fromEntries(ORDERS.map((o) => [o.number, o]));
  assert.equal(by.CV1015.status, 'paid'); assert.equal(by.CV1015.total, 14170); assert.equal(by.CV1015.fees, 464);
  assert.equal(by.CV1016.status, 'cancelled', 'cancelled then refunded: a cancellation, not a sale'); assert.equal(by.CV1016.total, 0); assert.equal(by.CV1016.fees, 178, 'Shopify keeps its fee');
  assert.equal(by.CV1008.status, 'cancelled');
  assert.equal(by.CV1004.status, 'partially_refunded'); assert.equal(by.CV1004.refunded, 3099);
  assert.equal(by.CV1015.lines[0].sku, 'CV-CN-30TH-BOX'); assert.equal(by.CV1015.lines[0].qty, 3);
  assert.equal(by.CV1015.url, 'https://admin.shopify.com/store/qwnmi0-90/orders/8542532043089');
});

test('totals over all time match the store: £1,129.50 from 11 orders, £49.39 fees', () => {
  const s = summarize(ORDERS, {});
  assert.equal(s.total.sales, 112950); assert.equal(s.total.orders, 11); assert.equal(s.total.fees, 4939, 'incl. fees kept on cancelled orders');
  assert.equal(s.total.gross, 112950 + 3099); assert.equal(s.total.refunds, 3099, 'CV1004 partial refund');
  assert.equal(s.total.units, 34, 'units sold'); assert.equal(s.total.returnedUnits, 1, 'the refunded line on CV1004');
  assert.equal(s.total.profit, 112950 - 4939);
  assert.equal(s.total.missingCost, 34);
  assert.equal(s.byPlatform.shopify.sales, 112950); assert.equal(s.byPlatform.ebay.sales, 0);
});

test('profit uses postage per order and item costs; units without a cost are reported', () => {
  const P = new Products();
  P.create({ name: '30th box', sku: 'CV-CN-30TH-BOX', cost: 3850 });
  const s = summarize(ORDERS, { products: P, postage: { shopify: 320 } });
  assert.equal(s.total.cogs, 3850 * 3);
  assert.equal(s.total.postage, 320 * 11);
  assert.equal(s.total.profit, 112950 - 4939 - 3520 - 11550);
  assert.equal(s.total.missingCost, 31);
});

test('UK days and ranges follow Europe/London across the clock change', () => {
  assert.equal(ukDay(Date.parse('2026-07-01T23:30:00Z')), '2026-07-02');     // BST
  assert.equal(ukDay(Date.parse('2026-12-01T23:30:00Z')), '2026-12-01');     // GMT
  assert.equal(new Date(ukDayStart(Date.parse('2026-07-02T10:00:00Z'))).toISOString(), '2026-07-01T23:00:00.000Z');
  const now = Date.parse('2026-12-19T00:30:00Z');
  assert.equal(new Date(range('today', now).from).toISOString(), '2026-12-19T00:00:00.000Z');
  assert.equal(new Date(range('mtd', now).from).toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(new Date(range('7d', now).from).toISOString(), '2026-12-13T00:00:00.000Z');
  const s = summarize(ORDERS, { ...range('30d', now) });
  assert.deepEqual(s.byDay.length, 30);
});

test('products: SKU match is automatic, explicit matches move listings, suggestions need confirmation', () => {
  const P = new Products();
  const g = P.create({ name: 'Gold Mystery Pack', sku: 'cv-mp-gold', cost: 2000 });
  assert.equal(g.sku, 'CV-MP-GOLD');
  assert.equal(P.costFor('ebay', { sku: 'CV-MP-GOLD', variantRef: '9' }), 2000, 'same SKU on another platform');
  P.assign('ebay:777', g.id);
  assert.equal(P.costFor('ebay', { sku: null, variantRef: '777' }), 2000);
  P.unassign('ebay:777');
  assert.equal(P.costFor('ebay', { sku: null, variantRef: '777' }), null);
  assert.ok(similarity('Pokémon Chinese 30th Celebration Booster Box', 'Pokemon 30th Celebration Chinese Booster Box (sealed)') > 0.8);
  const t = P.table([{ ref: 'ebay:5', platform: 'ebay', sku: null, title: 'Gold Mystery Pack Pokemon' }], ORDERS);
  assert.ok(t.suggestions.some((x) => x.ref === 'ebay:5' && x.group === g.id));
  assert.equal(P.groupFor('ebay:5', null), null, 'not merged until confirmed');
  assert.throws(() => P.assign('ebay:1', 'g999'), /unknown product/);
});

test('shop domain: only *.myshopify.com, so the secret is never sent elsewhere', () => {
  assert.equal(shopDomain('qwnmi0-90'), 'qwnmi0-90.myshopify.com');
  assert.equal(shopDomain('https://qwnmi0-90.myshopify.com/admin'), 'qwnmi0-90.myshopify.com');
  assert.throws(() => shopDomain('evil.com'), /myshopify\.com/);
  assert.throws(() => shopDomain('x.myshopify.com.evil.com'), /myshopify\.com/);
});

test('Shopify connector: client-credentials token, GraphQL pages, test orders skipped, token refreshed on 401', async () => {
  const calls = [];
  let tokens = 0, first401 = true;
  const http = async (url, o) => {
    calls.push({ url, o });
    if (url.endsWith('/admin/oauth/access_token')) { tokens++; assert.deepEqual(o.body, { grant_type: 'client_credentials', client_id: 'cid', client_secret: 'sec' }); return { access_token: `t${tokens}`, expires_in: 86399, scope: 'read_orders' }; }
    if (first401) { first401 = false; const e = new Error('HTTP 401'); e.status = 401; throw e; }
    const after = o.body.variables.after;
    if (!after) return { data: { orders: { nodes: FIX.slice(0, 10), pageInfo: { hasNextPage: true, endCursor: 'c1' } } } };
    return { data: { orders: { nodes: [...FIX.slice(10), { ...FIX[0], id: 'gid://shopify/Order/1', test: true }], pageInfo: { hasNextPage: false, endCursor: null } } } };
  };
  const c = new Shopify({ cfg: () => ({ shop: 'qwnmi0-90.myshopify.com', clientId: 'cid' }), secret: () => 'sec', http });
  const got = await c.orders(Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(got.length, 16, 'test order skipped');
  assert.equal(tokens, 2, 'new token after a 401');
  const gql = calls.filter((x) => x.url.includes('/graphql.json'));
  assert.match(gql[gql.length - 1].o.body.variables.q, /^updated_at:>='2026-12-01T00:00:00.000Z'$/);
  assert.equal(gql[gql.length - 1].o.headers['X-Shopify-Access-Token'], 't2');
});

function engineRig(orders = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  let list = orders.slice(), now = Date.parse('2026-12-19T12:00:00Z');
  const conn = { configured: () => true, orders: async () => list.slice(), products: async () => [] };
  const alerts = [], phone = [];
  const http = async (url, o) => { phone.push({ url, o }); return {}; };
  const e = new SalesEngine({ connectors: { shopify: conn, ebay: { configured: () => false }, tiktok: { configured: () => false }, whatnot: { configured: () => false } }, store: new Store(dir), settings: () => ({ postage: {}, alerts: { telegram: { enabled: true, chatId: '12345' }, discord: { enabled: false } } }), secret: (n) => (n === 'telegramBotToken' ? '123456:ABCDEFGHIJKLMNOPQRSTUVWX' : ''), http, notify: (o, t) => alerts.push(t), now: () => now });
  return { e, alerts, phone, dir, setOrders: (l) => { list = l; }, setNow: (t) => { now = t; } };
}

test('sync: history load raises no alerts; a new order afterwards alerts once (desktop + Telegram)', async () => {
  const r = engineRig(ORDERS);
  await r.e.sync('shopify');
  assert.equal(r.alerts.length, 0, 'no alerts for the backfill');
  assert.equal(r.e.allOrders().length, 16);
  const fresh = { ...ORDERS[1], key: 'shopify:999', id: '999', number: 'CV1017', createdAt: Date.parse('2026-12-19T11:58:00Z') };
  r.setOrders([fresh]);
  await Promise.all([r.e.sync('shopify'), r.e.sync('shopify')]);
  await r.e.sync('shopify');
  assert.equal(r.alerts.length, 1, 'one alert, even with overlapping syncs and re-fetches');
  assert.match(r.alerts[0].title, /New sale · Shopify · £141\.70/);
  assert.equal(r.phone.length, 1); assert.match(r.phone[0].url, /^https:\/\/api\.telegram\.org\/bot123456:/);
  assert.equal(r.e.dashboard({ rangeName: 'all' }).feed[0].number, 'CV1017');
  // Persisted: a restart keeps orders and does not re-alert.
  const again = new SalesEngine({ connectors: { shopify: { configured: () => true, orders: async () => [fresh], products: async () => [] }, ebay: { configured: () => false }, tiktok: { configured: () => false }, whatnot: { configured: () => false } }, store: new Store(r.dir), settings: () => ({ alerts: {} }), secret: () => '', http: async () => ({}), notify: () => r.alerts.push('x') });
  await again.sync('shopify');
  assert.equal(r.alerts.length, 1);
  assert.equal(again.allOrders().length, 17);
});

test('sync: an old order seen for the first time (e.g. edited) is not announced as a new sale', async () => {
  const r = engineRig([]);
  await r.e.sync('shopify');
  r.setOrders([{ ...ORDERS[3], key: 'shopify:5', createdAt: Date.parse('2026-12-10T10:00:00Z') }]);
  await r.e.sync('shopify');
  assert.equal(r.alerts.length, 0);
});

test('http: reads retry on 429/5xx, writes are sent once; only https', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return { ok: n > 2, status: n > 2 ? 200 : 503, headers: { get: () => null }, text: async () => '{"a":1}' }; };
  const http = makeHttp({ fetchImpl, sleep: async () => {} });
  assert.deepEqual(await http('https://x.test/a'), { a: 1 });
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(http('https://x.test/a', { method: 'POST', body: {} }), /HTTP 503/);
  assert.equal(n, 1, 'a write is never retried');
  await assert.rejects(http('http://x.test/a'), /only https/);
});

test('alerts: text, Discord webhook check, phone alert skipped without valid settings', async () => {
  const t = saleText({ platform: 'shopify', number: 'CV1', total: 14170, lines: [{ title: 'Box', qty: 3 }, { title: 'Pack', qty: 1 }, { title: 'Coin', qty: 1 }, { title: 'X', qty: 0 }] });
  assert.equal(t.title, 'New sale · Shopify · £141.70'); assert.equal(t.body, 'Box ×3, Pack +1 more (CV1)');
  assert.ok(DISCORD_RE.test('https://discord.com/api/webhooks/123/abc-DEF'));
  assert.ok(!DISCORD_RE.test('https://evil.com/api/webhooks/123/abc'));
  const sent = [];
  await sendPhone({ platform: 'shopify', number: 'X', total: 1, lines: [] }, { settings: { alerts: { telegram: { enabled: true, chatId: 'abc' }, discord: { enabled: true } } }, secret: () => 'bad', http: async (u) => sent.push(u), log: () => {} });
  assert.equal(sent.length, 0);
  assert.equal(pence('141.7'), 14170); assert.throws(() => pence('abc'), /not an amount/);
});
