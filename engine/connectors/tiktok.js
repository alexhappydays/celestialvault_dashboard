'use strict';
// TikTok Shop: Partner API (version 202309 for orders, 202501 for finance), read-only.
//
// Sign-in: the seller authorises the app (a "Seller in-house" custom app made in Partner Center) on TikTok's
// own page; TikTok redirects to the app's redirect URL with ?code=…, which the main process catches before it
// loads. The code is swapped for tokens at auth.tiktok-shops.com (sent once). The refresh token is stored
// encrypted; access tokens stay in memory.
//
// Every API call is signed: HMAC-SHA256(app_secret, app_secret + path + sorted(key+value, without sign and
// access_token) + body + app_secret), hex. The access token goes in the x-tts-access-token header.
//
// Fees and refunds come from the finance API once TikTok has settled an order, which happens days after
// delivery. Orders waiting for settlement are kept in a small cache and checked again every few hours.
const crypto = require('crypto');
const { pence } = require('../model');

const API = 'https://open-api.tiktokglobalshop.com';
const TOKEN_GET = 'https://auth.tiktok-shops.com/api/v2/token/get';
const TOKEN_REFRESH = 'https://auth.tiktok-shops.com/api/v2/token/refresh';
const AUTHORIZE = 'https://services.tiktokshop.com/open/authorize';
const APP_KEY_RE = /^[a-z0-9]{8,32}$/i;
const SECRET_RE = /^[a-z0-9]{20,64}$/i;
const SERVICE_ID_RE = /^\d{6,30}$/;
const FIN_RECHECK_MS = 6 * 3600e3;
const FIN_PER_SYNC = 25;
const FIN_GIVE_UP_MS = 120 * 86400e3;

class TiktokLoginNeeded extends Error {}

/** The signature TikTok checks on every call. */
function sign(appSecret, path, params, body = '') {
  const keys = Object.keys(params).filter((k) => k !== 'sign' && k !== 'access_token').sort();
  const base = appSecret + path + keys.map((k) => k + params[k]).join('') + body + appSecret;
  return crypto.createHmac('sha256', appSecret).update(base).digest('hex');
}

/** Accepts a Service ID or the authorisation link copied from Partner Center. */
function serviceIdFrom(input) {
  const s = String(input || '').trim();
  if (SERVICE_ID_RE.test(s)) return s;
  try { const u = new URL(s); const id = u.searchParams.get('service_id'); if (/(^|\.)tiktokshop\.com$/.test(u.hostname) && id && SERVICE_ID_RE.test(id)) return id; } catch { /* not a link */ }
  return null;
}

const SENT = new Set(['PARTIALLY_SHIPPING', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED']);
const UNSENT = new Set(['UNPAID', 'ON_HOLD', 'AWAITING_SHIPMENT', 'AWAITING_COLLECTION']);

/** One record from return_refund/returns/search -> { id, orderId, at, amount, done, state, type, skus }. */
function mapReturn(r) {
  const st = String(r.return_status || '').toUpperCase();
  const ra = r.refund_amount || {};
  const state = /REJECT/.test(st) ? 'declined' : /CANCEL/.test(st) ? 'closed' : /COMPLETE/.test(st) ? 'closed' : /PENDING|REQUEST/.test(st) && !/SUCCESS/.test(st) ? 'requested' : 'open';
  return {
    id: String(r.return_id || ''), orderId: String(r.order_id || ''),
    at: (Number(r.update_time) || Number(r.create_time) || 0) * 1000,
    amount: Math.abs(pence(ra.refund_total || ra.refund_subtotal || 0)),
    done: /COMPLETE/.test(st), state, type: String(r.return_type || '').toUpperCase(),
    skus: (r.return_line_items || []).map((x) => String(x.sku_id || x.product_id || '')).filter(Boolean),
  };
}

/** One order from orders/search -> the common Order shape (finance and returns applied). Buyer details are dropped.
 *  rets: this order's returns (mapReturn). Money refunded comes from finance once settled, else from completed returns. */
function mapOrder(o, fin = null, rets = []) {
  const p = o.payment || {};
  const status = String(o.status || '').toUpperCase();
  const lines = new Map();
  let cancelledValue = 0;
  const cancelledLines = new Map();
  for (const l of o.line_items || []) {          // TikTok lists one line per unit
    const unit = pence(l.original_price || l.sale_price || 0) - pence(l.seller_discount || 0);
    const gone = String(l.display_status || '').toUpperCase() === 'CANCELLED';
    const k = l.sku_id || l.product_id || l.product_name;
    const x = lines.get(k) || { sku: (l.seller_sku || '').trim() || null, title: `${l.product_name || ''}${l.sku_name && l.sku_name !== 'Default' ? ` · ${l.sku_name}` : ''}`.slice(0, 200), productRef: l.product_id ? String(l.product_id) : null, variantRef: l.sku_id ? String(l.sku_id) : null, qty: 0, qtyOrdered: 0, unitPrice: pence(l.original_price || l.sale_price || 0) };
    x.qtyOrdered += 1; if (!gone && status !== 'CANCELLED') x.qty += 1;
    if (gone) { cancelledValue += unit; cancelledLines.set(k, (cancelledLines.get(k) || 0) + 1); }
    lines.set(k, x);
  }
  const keys = [...lines.keys()], list = [...lines.values()];
  const fulfilled = SENT.has(status) ? true : UNSENT.has(status) ? false : null;
  // What the seller sold for: list price − the seller's own discounts, plus postage before the seller's postage
  // discount. Platform-funded discounts are paid back to the seller, so they are not subtracted.
  const itemsGross = pence(p.original_total_product_price || p.sub_total || 0);
  const discounts = pence(p.seller_discount || 0) + pence(p.shipping_fee_seller_discount || 0);
  const shipping = pence(p.original_shipping_fee || p.shipping_fee || 0);
  const gross = Math.max(0, itemsGross - discounts + shipping);
  const updatedAt = (Number(o.update_time) || Number(o.create_time) || 0) * 1000;
  const refunds = [];
  if (cancelledValue > 0 && status !== 'CANCELLED') refunds.push({ id: `tiktok:${o.id}:cancelled-items`, at: updatedAt, amount: cancelledValue, kind: 'refund', lines: [...cancelledLines].map(([k, q]) => ({ i: keys.indexOf(k), qty: q, restocked: true })) });
  for (const r of rets.filter((x) => x.done && x.amount > 0)) {
    const counted = new Map();
    for (const sku of r.skus) { const i = list.findIndex((l) => l.variantRef === sku || l.productRef === sku); if (i >= 0) counted.set(i, (counted.get(i) || 0) + 1); }
    refunds.push({ id: `tiktok:${r.id}`, at: r.at, amount: r.amount, kind: /RETURN/.test(r.type) ? 'return' : 'refund', lines: counted.size ? [...counted].map(([i, q]) => ({ i, qty: q, restocked: /RETURN/.test(r.type) || fulfilled === false })) : null });
  }
  const itemised = refunds.reduce((a, r) => a + r.amount, 0);
  const refunded = Math.min(gross, Math.max(itemised, (fin ? fin.refunded : 0) + cancelledValue));
  const st = status === 'CANCELLED' ? 'cancelled' : status === 'UNPAID' ? 'pending' : refunded >= gross && gross > 0 ? 'refunded' : refunded > 0 ? 'partially_refunded' : 'paid';
  for (const r of refunds) for (const x of r.lines || []) { const l = list[x.i]; if (l && x.qty) l.qty = Math.max(0, l.qty - (r.id.endsWith('cancelled-items') ? 0 : x.qty)); }
  const open = rets.filter((x) => !x.done).sort((a, b) => b.at - a.at)[0];
  const id = String(o.id);
  return {
    key: `tiktok:${id}`, platform: 'tiktok', id, number: id,
    createdAt: (Number(o.create_time) || 0) * 1000, updatedAt,
    status: st, currency: p.currency || 'GBP', itemsGross, discounts, shipping, tax: 0, gross,
    total: st === 'cancelled' ? 0 : gross - refunded, refunded, refunds, fulfilled,
    returnState: open ? open.state : null,
    fees: fin ? fin.fees : 0, feesPending: !fin || !fin.settled,
    tiktokStatus: status, lines: list,
    url: `https://seller-uk.tiktok.com/order/detail?order_no=${encodeURIComponent(id)}`,
  };
}

/** Finance statement for one order -> { fees, refunded } in pence. Amounts are signed; costs are negative. */
function mapFinance(d) {
  if (!d || !Array.isArray(d.sku_transactions) || !d.sku_transactions.length) return null;
  let refunded = 0;
  for (const t of d.sku_transactions) {
    const r = t.revenue_breakdown || {};
    refunded += Math.abs(pence(r.refund_subtotal_before_discount_amount || 0)) - Math.abs(pence(r.seller_discount_refund_amount || 0));
  }
  return { fees: Math.abs(pence(d.fee_and_tax_amount || d.fee_tax_amount || 0)), refunded: Math.max(0, refunded), settled: true };
}

class Tiktok {
  /** cfg() -> { appKey, serviceId, shopCipher, shopName }; cache: { load(), save(obj) } for orders awaiting settlement. */
  constructor({ cfg, secret, setSecret, saveCfg, cache, http, now = Date.now, onLoginNeeded = () => {} }) {
    Object.assign(this, { cfg, secret, setSecret, saveCfg, cacheStore: cache, http, now, onLoginNeeded });
    this.token = null;
  }
  keysSet() { const c = this.cfg() || {}; return !!(c.appKey && c.serviceId && this.secret('tiktokAppSecret')); }
  configured() { return this.keysSet() && !!this.secret('tiktokRefreshToken') && !!(this.cfg() || {}).shopCipher; }
  needsLogin() { return this.keysSet() && !this.configured(); }
  authorizeUrl(state) { return `${AUTHORIZE}?${new URLSearchParams({ service_id: this.cfg().serviceId, state })}`; }

  async tokenCall(url, params, { once }) {
    const q = new URLSearchParams({ app_key: this.cfg().appKey, app_secret: this.secret('tiktokAppSecret'), ...params });
    const r = await this.http(`${url}?${q}`, once ? { read: false, retries: 0 } : {});
    if (!r || r.code !== 0 || !r.data || !r.data.access_token) {
      const e = new Error(`TikTok refused the sign-in: ${(r && r.message) || 'no token returned'}`); e.tiktokCode = r && r.code; throw e;
    }
    if (r.data.refresh_token) this.setSecret('tiktokRefreshToken', r.data.refresh_token);
    const exp = (Number(r.data.access_token_expire_in) || 0) * 1000;   // an epoch time, not a duration
    this.token = { access: r.data.access_token, expiresAt: exp > this.now() ? Math.min(exp, this.now() + 6 * 86400e3) : this.now() + 2 * 3600e3 };
    return r.data;
  }
  /** Swaps the one-time code for tokens (sent once), then picks the shop this account authorised. */
  async exchange(code) {
    const d = await this.tokenCall(TOKEN_GET, { auth_code: code, grant_type: 'authorized_code' }, { once: true });
    const shops = await this.call('GET', '/authorization/202309/shops', {}, null, { noShop: true });
    const list = (shops && shops.shops) || [];
    const shop = list.find((s) => s.region === 'GB') || list[0];
    if (!shop) throw new Error('TikTok returned no shop for this account');
    this.saveCfg({ shopCipher: shop.cipher, shopName: shop.name || '', signedInAt: this.now(), refreshExpiresAt: (Number(d.refresh_token_expire_in) || 0) * 1000 });
    return { shop: shop.name, region: shop.region };
  }
  async accessToken() {
    if (this.token && this.token.expiresAt - 10 * 60e3 > this.now()) return this.token.access;
    const refresh = this.secret('tiktokRefreshToken');
    if (!refresh) throw new TiktokLoginNeeded('TikTok Shop needs you to authorise the app again.');
    try { await this.tokenCall(TOKEN_REFRESH, { refresh_token: refresh, grant_type: 'refresh_token' }, { once: false }); }
    catch (e) {
      // Only TikTok saying the refresh token itself is bad ends the sign-in; anything else is tried again later.
      if (e.tiktokCode != null && /refresh[_ ]?token|expired|invalid|revoked|deauthori/i.test(e.message)) {
        this.setSecret('tiktokRefreshToken', ''); this.token = null; this.onLoginNeeded();
        throw new TiktokLoginNeeded(`TikTok Shop sign-in has ended (${e.message.replace(/^TikTok refused the sign-in: /, '')}). Press "Authorise on TikTok" again.`);
      }
      throw e;
    }
    return this.token.access;
  }
  /** One signed API call. Retries once with a fresh token when TikTok says the token expired. */
  async call(method, path, query = {}, body = null, { noShop = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const access = await this.accessToken();
      const params = { app_key: this.cfg().appKey, timestamp: String(Math.floor(this.now() / 1000)), ...(noShop ? {} : { shop_cipher: this.cfg().shopCipher }), ...query };
      const raw = body == null ? '' : JSON.stringify(body);
      params.sign = sign(this.secret('tiktokAppSecret'), path, params, raw);
      const r = await this.http(`${API}${path}?${new URLSearchParams(params)}`, { method, read: true, headers: { 'x-tts-access-token': access }, body: body == null ? null : raw });
      if (r && r.code === 0) return r.data;
      const msg = String((r && r.message) || 'no response');
      if (attempt === 0 && /access[_ ]?token|expired|invalid.*token/i.test(msg)) { this.token = null; continue; }
      throw new Error(`TikTok Shop: ${msg.slice(0, 200)}${r && r.code ? ` (code ${r.code})` : ''}`);
    }
  }
  /** Orders updated at or after `since` (ms), everything when null; plus older orders whose settlement just arrived. */
  /** Returns and refunds updated since `since` (all when null), into cache.rets by order id. Needs the app's
   *  Return & Refund permission; without it this is skipped and retried once a day. */
  async loadReturns(since, cache) {
    if (cache.returnsOffAt && this.now() - cache.returnsOffAt < 86400e3) return;
    let token = '';
    try {
      for (let page = 0; page < 200; page++) {
        const q = { page_size: '50', ...(token ? { page_token: token } : {}) };
        const d = await this.call('POST', '/return_refund/202309/returns/search', q, since ? { update_time_ge: Math.floor(since / 1000) } : {});
        for (const raw of (d && d.return_orders) || []) {
          const r = mapReturn(raw);
          if (!r.orderId || !r.id) continue;
          const list = (cache.rets[r.orderId] || []).filter((x) => x.id !== r.id);
          list.push(r); cache.rets[r.orderId] = list.slice(-20);
        }
        token = d && d.next_page_token;
        if (!token) break;
      }
      cache.returnsOffAt = 0;
    } catch (e) {
      if (/scope|permission|not authori|access denied/i.test(e.message)) { cache.returnsOffAt = this.now(); return; }
      throw e;
    }
  }
  async orders(since) {
    const cache = Object.assign({ fin: {}, pend: {}, rets: {} }, this.cacheStore.load());
    await this.loadReturns(since, cache);
    const out = new Map();
    let token = '';
    for (let page = 0; page < 500; page++) {
      const q = { page_size: '100', sort_field: 'update_time', sort_order: 'ASC', ...(token ? { page_token: token } : {}) };
      const d = await this.call('POST', '/order/202309/orders/search', q, since ? { update_time_ge: Math.floor(since / 1000) } : {});
      for (const raw of (d && d.orders) || []) {
        const id = String(raw.id);
        const o = mapOrder(raw, cache.fin[id], cache.rets[id] || []);
        out.set(id, o);
        if (o.feesPending && o.status !== 'cancelled' && o.status !== 'pending') cache.pend[id] = raw;
      }
      token = d && d.next_page_token;
      if (!token) break;
    }
    // Settlement: a few orders per sync, each checked at most every six hours.
    const due = Object.keys(cache.pend).filter((id) => !cache.fin[id] || (!cache.fin[id].settled && this.now() - (cache.fin[id].checkedAt || 0) > FIN_RECHECK_MS));
    for (const id of due.slice(0, FIN_PER_SYNC)) {
      let f = null;
      try { f = mapFinance(await this.call('GET', `/finance/202501/orders/${encodeURIComponent(id)}/statement_transactions`, {})); }
      catch (e) { if (/scope|permission|not authori/i.test(e.message)) throw new Error('TikTok Shop has not given the app the Finance permission: add it in Partner Center and authorise again.'); continue; }
      cache.fin[id] = f ? { ...f, checkedAt: this.now() } : { fees: 0, refunded: 0, settled: false, checkedAt: this.now() };
      if (f) out.set(id, mapOrder(cache.pend[id], f, cache.rets[id] || []));
    }
    for (const [id, raw] of Object.entries(cache.pend)) {
      const age = this.now() - (Number(raw.create_time) || 0) * 1000;
      const f = cache.fin[id];   // old orders are still checked once (they are usually settled by then)
      if ((f && f.settled) || (f && age > FIN_GIVE_UP_MS)) delete cache.pend[id];
    }
    this.cacheStore.save(cache);
    return [...out.values()];
  }
  async products() { return []; }
  async test() {
    const d = await this.call('GET', '/authorization/202309/shops', {}, null, { noShop: true });
    const s = ((d && d.shops) || []).find((x) => x.cipher === this.cfg().shopCipher) || {};
    return { ok: true, detail: `TikTok Shop · ${s.name || this.cfg().shopName || 'shop'}${s.region ? ` · ${s.region}` : ''}` };
  }
}

module.exports = { Tiktok, sign, mapOrder, mapReturn, mapFinance, serviceIdFrom, TiktokLoginNeeded, APP_KEY_RE, SECRET_RE };
