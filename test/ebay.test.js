'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Ebay, mapOrder, EbayLoginNeeded, APP_ID_RE, CERT_ID_RE } = require('../engine/connectors/ebay');
const { summarize } = require('../engine/metrics');

const A = (v) => ({ value: String(v), currency: 'GBP' });
const order = (over = {}) => ({
  orderId: '12-34567-89012', salesRecordReference: '1042', creationDate: '2026-12-18T20:15:00.000Z', lastModifiedDate: '2026-12-18T20:16:00.000Z',
  orderPaymentStatus: 'PAID', cancelStatus: { cancelState: 'NONE_REQUESTED' },
  pricingSummary: { priceSubtotal: A('89.98'), deliveryCost: A('3.99'), priceDiscount: A('5.00'), tax: A('0.00'), fee: A('1.20'), total: A('90.17') },
  paymentSummary: { refunds: [] }, totalMarketplaceFee: A('12.40'),
  buyer: { username: 'someone', buyerRegistrationAddress: { fullName: 'Private Person' } },
  lineItems: [{ lineItemId: '1', legacyItemId: '387654321012', legacyVariationId: '55', sku: 'CV-CN-30TH-BOX', title: 'Pokemon Chinese 30th Celebration Booster Box', quantity: 2, lineItemCost: A('89.98') }],
  ...over,
});

test('eBay order maps to the common shape: sold price excludes eBay-collected taxes and buyer fees; buyer is never kept', () => {
  const o = mapOrder(order());
  assert.equal(o.key, 'ebay:12-34567-89012'); assert.equal(o.number, '#1042');
  assert.equal(o.total, 8998 - 500 + 399); assert.equal(o.fees, 1240); assert.equal(o.status, 'paid');
  assert.deepEqual(o.lines[0], { sku: 'CV-CN-30TH-BOX', title: 'Pokemon Chinese 30th Celebration Booster Box', productRef: '387654321012', variantRef: '387654321012-55', qty: 2, qtyOrdered: 2, unitPrice: 4499 });
  assert.equal(o.url, 'https://www.ebay.co.uk/sh/ord/details?orderid=12-34567-89012');
  assert.doesNotMatch(JSON.stringify(o), /someone|Private Person/);
});

test('eBay refunds, cancellations and pending payments', () => {
  const full = mapOrder(order({ orderPaymentStatus: 'FULLY_REFUNDED', paymentSummary: { refunds: [{ amount: A('88.97'), refundStatus: 'REFUNDED' }] } }));
  assert.equal(full.status, 'refunded'); assert.equal(full.total, 0); assert.equal(full.lines[0].qty, 0); assert.equal(full.fees, 1240);
  const part = mapOrder(order({ orderPaymentStatus: 'PARTIALLY_REFUNDED', paymentSummary: { refunds: [{ amount: A('10.00'), refundStatus: 'REFUNDED' }, { amount: A('5.00'), refundStatus: 'PENDING' }] } }));
  assert.equal(part.status, 'partially_refunded'); assert.equal(part.refunded, 1000); assert.equal(part.total, 8897 - 1000);
  const canc = mapOrder(order({ cancelStatus: { cancelState: 'CANCELED' } }));
  assert.equal(canc.status, 'cancelled'); assert.equal(canc.total, 0);
  assert.equal(mapOrder(order({ orderPaymentStatus: 'PENDING' })).status, 'pending');
  const s = summarize([mapOrder(order()), full, part, canc], {});
  assert.equal(canc.fees, 0, 'eBay credits fees on a cancellation');
  assert.equal(s.total.orders, 3, 'a refunded order was still a sale'); assert.equal(s.total.sales, 8897 + 7897); assert.equal(s.total.refunds, 8897 + 1000);
  assert.equal(s.byPlatform.ebay.fees, 1240 * 3);
});

function rig({ refresh = 'v^1.1#refresh', responses = [] } = {}) {
  const secrets = { ebayCertId: 'PRD-abcdef123456-7890-abcd', ebayRefreshToken: refresh };
  const calls = [];
  let now = Date.parse('2026-12-19T12:00:00Z'), loginNeeded = 0;
  const http = async (url, o = {}) => {
    calls.push({ url, o });
    const r = responses.shift();
    if (!r) throw new Error(`unexpected call ${url}`);
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(url, o) : r;
  };
  const c = new Ebay({ cfg: () => ({ appId: 'AlexHapp-Celestia-PRD-1a2b3c4d5-6e7f8a9b', ruName: 'Alex_Happy-AlexHapp-Celest-abcdef' }), secret: (n) => secrets[n] || '', setSecret: (n, v) => { secrets[n] = v; }, http, now: () => now, onLoginNeeded: () => loginNeeded++ });
  return { c, calls, secrets, get loginNeeded() { return loginNeeded; }, tick: (ms) => { now += ms; } };
}
const httpErr = (status, body) => Object.assign(new Error(`HTTP ${status}`), { status, body });

test('eBay sign-in URL and code exchange: Basic App ID:Cert ID, RuName as redirect, read-only scope; refresh token stored', async () => {
  const r = rig({ refresh: '', responses: [{ access_token: 'acc1', expires_in: 7200, refresh_token: 'v^1.1#new', refresh_token_expires_in: 47304000 }] });
  assert.equal(r.c.configured(), false); assert.equal(r.c.needsLogin(), true);
  const u = new URL(r.c.authorizeUrl('st8'));
  assert.equal(u.origin + u.pathname, 'https://auth.ebay.com/oauth2/authorize');
  assert.equal(u.searchParams.get('redirect_uri'), 'Alex_Happy-AlexHapp-Celest-abcdef'); assert.equal(u.searchParams.get('state'), 'st8');
  assert.equal(u.searchParams.get('scope'), 'https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly');
  await r.c.exchange('code123');
  const call = r.calls[0];
  assert.equal(call.url, 'https://api.ebay.com/identity/v1/oauth2/token'); assert.equal(call.o.method, 'POST'); assert.notEqual(call.o.read, true, 'the code is sent once');
  assert.equal(call.o.headers.Authorization, `Basic ${Buffer.from('AlexHapp-Celestia-PRD-1a2b3c4d5-6e7f8a9b:PRD-abcdef123456-7890-abcd').toString('base64')}`);
  assert.deepEqual(call.o.form, { grant_type: 'authorization_code', code: 'code123', redirect_uri: 'Alex_Happy-AlexHapp-Celest-abcdef' });
  assert.equal(r.secrets.ebayRefreshToken, 'v^1.1#new'); assert.equal(r.c.configured(), true);
});

test('eBay orders: refresh token -> access token, two-year first load, paging by 200, then lastmodifieddate', async () => {
  const page = (n, total) => ({ total, orders: Array.from({ length: n }, (_, i) => order({ orderId: `o${total}-${n}-${i}` })) });
  const r = rig({ responses: [{ access_token: 'acc', expires_in: 7200 }, page(200, 250), page(50, 250), page(3, 3)] });
  const first = await r.c.orders(null);
  assert.equal(first.length, 250);
  assert.deepEqual(r.calls[0].o.form, { grant_type: 'refresh_token', refresh_token: 'v^1.1#refresh', scope: 'https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly' });
  assert.equal(r.calls[1].url, 'https://api.ebay.com/sell/fulfillment/v1/order?filter=creationdate:%5B2024-12-20T12:00:00.000Z..%5D&limit=200&offset=0');
  assert.match(r.calls[2].url, /offset=200$/);
  assert.equal(r.calls[1].o.headers.Authorization, 'Bearer acc');
  await r.c.orders(Date.parse('2026-12-19T11:50:00Z'));
  assert.equal(r.calls.length, 4, 'access token reused');
  assert.equal(r.calls[3].url, 'https://api.ebay.com/sell/fulfillment/v1/order?filter=lastmodifieddate:%5B2026-12-19T11:50:00.000Z..%5D&limit=200&offset=0');
});

test('eBay: a 401 refreshes the access token once; a refused refresh token asks for sign-in; a network error does not', async () => {
  const r = rig({ responses: [{ access_token: 'a1', expires_in: 7200 }, httpErr(401, {}), { access_token: 'a2', expires_in: 7200 }, { total: 0, orders: [] }] });
  assert.deepEqual(await r.c.orders(Date.now()), []);
  assert.equal(r.calls[3].o.headers.Authorization, 'Bearer a2');

  const net = rig({ responses: [httpErr(503, {})] });
  await assert.rejects(net.c.orders(null), /HTTP 503/);
  assert.equal(net.secrets.ebayRefreshToken, 'v^1.1#refresh', 'a server error keeps the sign-in');

  const gone = rig({ responses: [httpErr(400, { error: 'invalid_grant', error_description: 'the provided authorization refresh token is invalid' })] });
  await assert.rejects(gone.c.orders(null), (e) => e instanceof EbayLoginNeeded && /sign in with eBay|Sign in with eBay/.test(e.message));
  assert.equal(gone.secrets.ebayRefreshToken, ''); assert.equal(gone.loginNeeded, 1);
  assert.equal(gone.c.needsLogin(), true);
});

test('eBay key formats: Production only', () => {
  assert.ok(APP_ID_RE.test('AlexHapp-Celestia-PRD-1a2b3c4d5-6e7f8a9b'));
  assert.ok(!APP_ID_RE.test('AlexHapp-Celestia-SBX-1a2b3c4d5-6e7f8a9b'));
  assert.ok(CERT_ID_RE.test('PRD-abcdef123456-7890-abcd-ef01-2345'));
  assert.ok(!CERT_ID_RE.test('SBX-abcdef123456-7890'));
});

test('main.js: the window cannot set or read the eBay refresh token; the sign-in window is locked down', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const user = main.match(/const USER_SECRETS = \[([^\]]+)\]/)[1];
  assert.doesNotMatch(user, /ebayRefreshToken/);
  assert.match(main, /USER_SECRETS\.includes\(a\.name\)/);
  const login = main.slice(main.indexOf('function signInWindow'), main.indexOf('/* ------------------------------------------------------------------ windows */'));
  assert.match(login, /sandbox: true/); assert.match(login, /contextIsolation: true/); assert.doesNotMatch(login, /preload/);
  assert.match(login, /partition: `signin-\$\{state\}`/, 'a throwaway session per sign-in');
  assert.match(login, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(login, /requireState \? back !== state/);
  assert.match(main, /'ebay:login'[\s\S]{0,400}requireState: true/);
});
