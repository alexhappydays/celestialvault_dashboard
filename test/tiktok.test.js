'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Tiktok, sign, mapOrder, mapFinance, serviceIdFrom, TiktokLoginNeeded } = require('../engine/connectors/tiktok');
const { summarize } = require('../engine/metrics');

const SECRET = 's3cr3tabcdefghijklmnop1234567890';

test('TikTok signature: secret + path + sorted key/values (no sign, no access_token) + body + secret, HMAC-SHA256 hex', () => {
  const params = { timestamp: '1734600000', shop_cipher: 'GCP_xyz', app_key: '6abc123def', page_size: '100', sort_field: 'update_time', access_token: 'never-signed', sign: 'old' };
  const body = '{"update_time_ge":1734500000}';
  const base = `${SECRET}/order/202309/orders/search` + 'app_key6abc123def' + 'page_size100' + 'shop_cipherGCP_xyz' + 'sort_fieldupdate_time' + 'timestamp1734600000' + body + SECRET;
  assert.equal(sign(SECRET, '/order/202309/orders/search', params, body), crypto.createHmac('sha256', SECRET).update(base).digest('hex'));
  assert.equal(sign(SECRET, '/authorization/202309/shops', { app_key: 'k', timestamp: '1' }), crypto.createHmac('sha256', SECRET).update(`${SECRET}/authorization/202309/shopsapp_keyktimestamp1${SECRET}`).digest('hex'));
});

test('Service ID: a number or the Partner Center authorisation link, nothing else', () => {
  assert.equal(serviceIdFrom('7312345678901234567'), '7312345678901234567');
  assert.equal(serviceIdFrom('https://services.tiktokshop.com/open/authorize?service_id=7312345678901234567'), '7312345678901234567');
  assert.equal(serviceIdFrom('https://evil.example/open/authorize?service_id=7312345678901234567'), null);
  assert.equal(serviceIdFrom('abc'), null);
});

const raw = (over = {}) => ({
  id: '578123456789012345', status: 'COMPLETED', create_time: 1797600000, update_time: 1797700000,
  payment: { currency: 'GBP', original_total_product_price: '120.00', seller_discount: '10.00', platform_discount: '5.00', sub_total: '105.00', original_shipping_fee: '3.99', shipping_fee_seller_discount: '0', shipping_fee: '3.99', total_amount: '108.99' },
  recipient_address: { name: 'Private Person' }, buyer_email: 'x@scs.tiktokw.us',
  line_items: [
    { id: 'l1', product_id: '1729', sku_id: '9001', product_name: 'Pokemon 30th Booster Box', sku_name: 'Default', seller_sku: 'CV-CN-30TH-BOX', original_price: '60.00', sale_price: '52.50', seller_discount: '5.00', display_status: 'COMPLETED' },
    { id: 'l2', product_id: '1729', sku_id: '9001', product_name: 'Pokemon 30th Booster Box', sku_name: 'Default', seller_sku: 'CV-CN-30TH-BOX', original_price: '60.00', sale_price: '52.50', seller_discount: '5.00', display_status: 'COMPLETED' },
  ],
  ...over,
});

test('TikTok order: one line per unit is grouped; platform-funded discount is not taken off; buyer dropped; fees wait for settlement', () => {
  const o = mapOrder(raw());
  assert.equal(o.total, 12000 - 1000 + 399); assert.equal(o.status, 'paid'); assert.equal(o.feesPending, true); assert.equal(o.fees, 0);
  assert.deepEqual(o.lines, [{ sku: 'CV-CN-30TH-BOX', title: 'Pokemon 30th Booster Box', productRef: '1729', variantRef: '9001', qty: 2, qtyOrdered: 2, unitPrice: 6000 }]);
  assert.doesNotMatch(JSON.stringify(o), /Private Person|scs\.tiktokw/);
  const fin = mapFinance({ fee_and_tax_amount: '-9.87', sku_transactions: [{ revenue_breakdown: { refund_subtotal_before_discount_amount: '-60.00', seller_discount_refund_amount: '5.00' } }] });
  assert.deepEqual(fin, { fees: 987, refunded: 5500, settled: true });
  const settled = mapOrder(raw(), fin);
  assert.equal(settled.status, 'partially_refunded'); assert.equal(settled.total, 11399 - 5500); assert.equal(settled.fees, 987); assert.equal(settled.feesPending, false);
  assert.equal(mapFinance({ sku_transactions: [] }), null, 'not settled yet');
});

test('TikTok cancellations: whole order or single units', () => {
  const c = mapOrder(raw({ status: 'CANCELLED' }));
  assert.equal(c.status, 'cancelled'); assert.equal(c.total, 0); assert.equal(c.lines[0].qty, 0);
  const one = mapOrder(raw({ status: 'AWAITING_SHIPMENT', line_items: [raw().line_items[0], { ...raw().line_items[1], display_status: 'CANCELLED' }] }));
  assert.equal(one.status, 'partially_refunded'); assert.equal(one.refunded, 5500); assert.equal(one.lines[0].qty, 1);
  assert.equal(mapOrder(raw({ status: 'UNPAID' })).status, 'pending');
  assert.equal(one.refunds[0].lines[0].restocked, true, 'a unit cancelled before dispatch never left');
  const s = summarize([mapOrder(raw()), c, one], {});
  assert.equal(s.total.orders, 2); assert.equal(s.total.units, 4); assert.equal(s.total.returnedUnits, 1, 'units sold less the cancelled unit = 3');
});

function rig({ responses = [], refresh = 'rt-1', cfg = {} } = {}) {
  const secrets = { tiktokAppSecret: SECRET, tiktokRefreshToken: refresh };
  const conf = { appKey: '6abc123def', serviceId: '7312345678901234567', shopCipher: 'GCP_xyz', shopName: 'Celestial Vault', ...cfg };
  let cache = {}, now = Date.parse('2026-12-19T12:00:00Z'), relog = 0;
  const calls = [];
  const http = async (url, o = {}) => { calls.push({ url, o }); const r = responses.shift(); if (!r) throw new Error(`unexpected ${url}`); if (r instanceof Error) throw r; return typeof r === 'function' ? r(url, o) : r; };
  const c = new Tiktok({ cfg: () => conf, secret: (n) => secrets[n] || '', setSecret: (n, v) => { secrets[n] = v; }, saveCfg: (p) => Object.assign(conf, p), cache: { load: () => JSON.parse(JSON.stringify(cache)), save: (x) => { cache = x; } }, http, now: () => now, onLoginNeeded: () => relog++ });
  return { c, calls, secrets, conf, get cache() { return cache; }, get relog() { return relog; }, tick: (ms) => { now += ms; } };
}
const tok = (n) => ({ code: 0, message: 'success', data: { access_token: `at-${n}`, access_token_expire_in: 1798000000, refresh_token: `rt-${n}`, refresh_token_expire_in: 1813000000 } });

test('TikTok sign-in: code exchange sent once, then the GB shop is chosen', async () => {
  const r = rig({ refresh: '', cfg: { shopCipher: '', shopName: '' }, responses: [tok(2), { code: 0, data: { shops: [{ cipher: 'ROW_us', region: 'US', name: 'Other' }, { cipher: 'GCP_gb', region: 'GB', name: 'Celestial Vault' }] } }] });
  assert.equal(r.c.needsLogin(), true);
  assert.match(r.c.authorizeUrl('s1'), /^https:\/\/services\.tiktokshop\.com\/open\/authorize\?service_id=7312345678901234567&state=s1$/);
  await r.c.exchange('auth-code');
  const t = new URL(r.calls[0].url);
  assert.equal(t.origin + t.pathname, 'https://auth.tiktok-shops.com/api/v2/token/get');
  assert.equal(t.searchParams.get('grant_type'), 'authorized_code'); assert.equal(t.searchParams.get('auth_code'), 'auth-code');
  assert.equal(r.calls[0].o.retries, 0, 'the one-time code is never re-sent');
  assert.equal(r.conf.shopCipher, 'GCP_gb'); assert.equal(r.secrets.tiktokRefreshToken, 'rt-2');
  const shops = new URL(r.calls[1].url);
  assert.equal(shops.searchParams.get('shop_cipher'), null); assert.ok(shops.searchParams.get('sign'));
  assert.equal(r.calls[1].o.headers['x-tts-access-token'], 'at-2');
});

test('TikTok orders: signed POST search with paging; settled orders get fees on a later sync; finance rechecked at most every 6 h', async () => {
  const r = rig({ responses: [
    tok(3),
    { code: 0, data: { return_orders: [] } },                                     // returns and refunds first
    { code: 0, data: { orders: [raw()], next_page_token: 'p2' } },
    { code: 0, data: { orders: [raw({ id: '2', status: 'CANCELLED' })], next_page_token: '' } },
    { code: 0, data: { sku_transactions: [] } },                                  // order 1 not settled yet
  ] });
  const first = await r.c.orders(null);
  assert.equal(first.length, 2);
  assert.match(r.calls[1].url, /\/return_refund\/202309\/returns\/search\?/);
  const search = r.calls[2];
  assert.equal(search.o.method, 'POST'); assert.equal(search.o.body, '{}');
  const u = new URL(search.url);
  const params = Object.fromEntries(u.searchParams); const sig = params.sign;
  assert.equal(sig, sign(SECRET, '/order/202309/orders/search', params, '{}'));
  assert.equal(new URL(r.calls[3].url).searchParams.get('page_token'), 'p2');
  assert.match(r.calls[4].url, /\/finance\/202501\/orders\/578123456789012345\/statement_transactions\?/);
  assert.ok(r.cache.pend['578123456789012345']); assert.ok(!r.cache.pend['2'], 'cancelled orders need no settlement');

  // An hour later nothing changed: no finance call. Seven hours later it is settled and the order comes back with fees.
  r.tick(3600e3);
  responsesPush(r, { code: 0, data: { return_orders: [] } }, { code: 0, data: { orders: [] } });
  assert.deepEqual(await r.c.orders(Date.parse('2026-12-19T11:50:00Z')), []);
  assert.equal(JSON.parse(r.calls[6].o.body).update_time_ge, Math.floor(Date.parse('2026-12-19T11:50:00Z') / 1000));
  r.tick(6 * 3600e3);
  responsesPush(r, { code: 0, data: { return_orders: [] } }, { code: 0, data: { orders: [] } }, { code: 0, data: { fee_and_tax_amount: '-9.87', sku_transactions: [{ revenue_breakdown: {} }] } });
  const later = await r.c.orders(Date.now());
  assert.equal(later.length, 1); assert.equal(later[0].fees, 987); assert.equal(later[0].feesPending, false);
  assert.ok(!r.cache.pend['578123456789012345'], 'settled orders leave the queue');
});
function responsesPush(r, ...xs) { r.c.http = ((orig) => async (url, o) => { if (xs.length) { r.calls.push({ url, o }); return xs.shift(); } return orig(url, o); })(r.c.http); }

test('TikTok tokens: an expired access token is refreshed once; a revoked refresh token asks to authorise; a network error keeps it', async () => {
  const r = rig({ responses: [tok(4), { code: 105002, message: 'Expired access token' }, tok(5), { code: 0, data: { return_orders: [] } }, { code: 0, data: { orders: [] } }] });
  await r.c.orders(Date.now());
  assert.equal(r.calls[3].o.headers['x-tts-access-token'], 'at-5');

  const gone = rig({ responses: [{ code: 105003, message: 'Invalid refresh token' }] });
  await assert.rejects(gone.c.orders(null), (e) => e instanceof TiktokLoginNeeded);
  assert.equal(gone.secrets.tiktokRefreshToken, ''); assert.equal(gone.relog, 1);

  const busy = rig({ responses: [Object.assign(new Error('HTTP 503'), { status: 503 })] });
  await assert.rejects(busy.c.orders(null), /503/);
  assert.equal(busy.secrets.tiktokRefreshToken, 'rt-1');
  const odd = rig({ responses: [{ code: 36009004, message: 'system busy' }] });
  await assert.rejects(odd.c.orders(null), /system busy/);
  assert.equal(odd.secrets.tiktokRefreshToken, 'rt-1', 'an unrelated TikTok error does not end the sign-in');
});

test('main.js: refresh tokens are never settable from the window; both sign-ins use the locked-down window', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const user = main.match(/const USER_SECRETS = \[([^\]]+)\]/)[1];
  assert.doesNotMatch(user, /RefreshToken/);
  assert.match(main, /'tiktok:login': async/);
  assert.equal((main.match(/await signInWindow\(/g) || []).length, 2);
});
