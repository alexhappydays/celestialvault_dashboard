'use strict';
// eBay: Sell Fulfillment API, read-only (scope sell.fulfillment.readonly).
//
// Sign-in is eBay's authorization-code flow. The app opens eBay's own sign-in page in a window, the seller
// approves, and eBay redirects to the RuName's "auth accepted URL" with ?code=…; the main process catches
// that redirect before it loads, checks `state`, and swaps the code for tokens
// (POST https://api.ebay.com/identity/v1/oauth2/token, Basic App ID:Cert ID). The refresh token (about
// 18 months) is stored encrypted; access tokens (2 hours) live in memory only.
//
// Orders: GET /sell/fulfillment/v1/order, 200 per page, filtered by lastmodifieddate after the first load.
// eBay keeps orders for two years. Fees come from the order's totalMarketplaceFee.
const { pence } = require('../model');

const AUTH_URL = 'https://auth.ebay.com/oauth2/authorize';
const TOKEN_URL = 'https://api.ebay.com/identity/v1/oauth2/token';
const ORDERS_URL = 'https://api.ebay.com/sell/fulfillment/v1/order';
const SCOPES = ['https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly'];
const HISTORY_MS = 729 * 86400e3;        // getOrders returns at most two years
const APP_ID_RE = /^[\w.-]{6,60}-PRD-[\w-]{6,60}$/;
const CERT_ID_RE = /^PRD-[\w-]{10,80}$/;
const RUNAME_RE = /^[\w.-]{6,120}$/;

class EbayLoginNeeded extends Error {}

const amt = (a) => (a && a.value != null ? pence(a.value) : 0);

/** One Fulfillment API order -> the common Order shape. Buyer details are never kept.
 *  Refunds are read at both levels eBay uses: the order (paymentSummary.refunds) and each line item
 *  (lineItems[].refunds), each with its own date. A cancelled order is not a sale; eBay credits its fees. */
function mapOrder(o) {
  const ps = o.pricingSummary || {};
  // What the seller sold for: items − discounts + postage the buyer paid (+ adjustments). eBay's own total
  // also carries taxes and buyer fees that eBay collects and keeps, so it is not used.
  const itemsGross = amt(ps.priceSubtotal), discounts = amt(ps.priceDiscount) + amt(ps.deliveryDiscount);
  const shipping = amt(ps.deliveryCost), adjustment = amt(ps.adjustment);
  const gross = Math.max(0, itemsGross - discounts + shipping + adjustment);
  const id = String(o.orderId);
  const items = o.lineItems || [];
  const done = (r) => String(r.refundStatus || 'REFUNDED').toUpperCase() === 'REFUNDED';
  const refunds = [];
  for (const r of ((o.paymentSummary && o.paymentSummary.refunds) || []).filter(done)) {
    refunds.push({ id: `ebay:${r.refundId || r.refundReferenceId || `${id}:o${refunds.length}`}`, at: Date.parse(r.refundDate) || null, amount: amt(r.amount), kind: 'refund', lines: null });
  }
  items.forEach((l, i) => {
    const cost = amt(l.lineItemCost), qty = Number(l.quantity) || 0;
    for (const r of (l.refunds || []).filter(done)) {
      const a = amt(r.amount);
      refunds.push({ id: `ebay:${r.refundId || r.refundReferenceId || `${id}:l${i}:${refunds.length}`}`, at: Date.parse(r.refundDate) || null, amount: a, kind: 'refund', lines: cost > 0 && a >= cost ? [{ i, qty, restocked: true }] : null });
    }
  });
  let refunded = Math.min(gross, refunds.reduce((a, r) => a + r.amount, 0));
  const pay = String(o.orderPaymentStatus || '').toUpperCase();
  const cancelled = String((o.cancelStatus && o.cancelStatus.cancelState) || '').toUpperCase() === 'CANCELED';
  const fstat = String(o.orderFulfillmentStatus || '').toUpperCase();
  const fulfilled = fstat === 'FULFILLED' || fstat === 'IN_PROGRESS' ? true : fstat === 'NOT_STARTED' ? false : null;
  let status = pay === 'FULLY_REFUNDED' || (refunded >= gross && gross > 0) ? 'refunded' : pay === 'PARTIALLY_REFUNDED' || refunded > 0 ? 'partially_refunded' : pay === 'PENDING' || pay === 'FAILED' ? 'pending' : 'paid';
  if (cancelled) status = 'cancelled';
  if (status === 'refunded') {
    if (refunded < gross) refunded = gross;                                // eBay says fully refunded but itemised less
    // A full refund with no item detail: every unit came back (or was never sent).
    if (!refunds.some((r) => r.lines)) { const last = refunds[refunds.length - 1]; if (last) last.lines = items.map((l, i) => ({ i, qty: Number(l.quantity) || 0, restocked: true })); }
  }
  const gone = status === 'refunded' || status === 'cancelled';
  const back = new Map();
  for (const r of refunds) for (const x of r.lines || []) back.set(x.i, (back.get(x.i) || 0) + x.qty);
  const lines = items.map((l, i) => {
    const qty = Number(l.quantity) || 0;
    const item = l.legacyItemId ? String(l.legacyItemId) : null;
    return {
      sku: (l.sku || '').trim() || null,
      title: String(l.title || '').slice(0, 200),
      productRef: item,
      variantRef: item && l.legacyVariationId ? `${item}-${l.legacyVariationId}` : item,
      qty: gone ? 0 : Math.max(0, qty - (back.get(i) || 0)),
      qtyOrdered: qty,
      unitPrice: qty ? Math.round(amt(l.lineItemCost) / qty) : 0,
    };
  });
  return {
    key: `ebay:${id}`, platform: 'ebay', id,
    number: o.salesRecordReference ? `#${o.salesRecordReference}` : id,
    createdAt: Date.parse(o.creationDate), updatedAt: Date.parse(o.lastModifiedDate || o.creationDate),
    status, currency: (ps.total && ps.total.currency) || 'GBP',
    itemsGross, discounts, shipping, tax: 0, gross,
    total: status === 'cancelled' ? 0 : gross - refunded,
    refunded, refunds, fulfilled, returnState: null,
    fees: status === 'cancelled' ? 0 : amt(o.totalMarketplaceFee), lines,
    url: `https://www.ebay.co.uk/sh/ord/details?orderid=${encodeURIComponent(id)}`,
  };
}

class Ebay {
  /** cfg() -> { appId, ruName }; secret(name); setSecret(name, value); onLoginNeeded() when the refresh token is refused. */
  constructor({ cfg, secret, setSecret, http, now = Date.now, onLoginNeeded = () => {} }) {
    Object.assign(this, { cfg, secret, setSecret, http, now, onLoginNeeded });
    this.token = null;   // { access, expiresAt }
  }
  keysSet() { const c = this.cfg() || {}; return !!(c.appId && c.ruName && this.secret('ebayCertId')); }
  configured() { return this.keysSet() && !!this.secret('ebayRefreshToken'); }
  needsLogin() { return this.keysSet() && !this.secret('ebayRefreshToken'); }
  basic() { return `Basic ${Buffer.from(`${this.cfg().appId}:${this.secret('ebayCertId')}`).toString('base64')}`; }

  /** The URL of eBay's own sign-in and consent page. */
  authorizeUrl(state) {
    const c = this.cfg();
    const q = new URLSearchParams({ client_id: c.appId, redirect_uri: c.ruName, response_type: 'code', scope: SCOPES.join(' '), state, prompt: 'login' });
    return `${AUTH_URL}?${q}`;
  }
  /** Swaps the one-time code from the sign-in redirect for tokens. Sent once (a code can only be used once). */
  async exchange(code) {
    const r = await this.http(TOKEN_URL, { method: 'POST', headers: { Authorization: this.basic() }, form: { grant_type: 'authorization_code', code, redirect_uri: this.cfg().ruName } });
    if (!r || !r.refresh_token || !r.access_token) throw new Error('eBay did not return a token');
    this.setSecret('ebayRefreshToken', r.refresh_token);
    this.token = { access: r.access_token, expiresAt: this.now() + (Number(r.expires_in) || 7200) * 1000 };
    return { refreshExpiresAt: this.now() + (Number(r.refresh_token_expires_in) || 47304000) * 1000 };
  }
  async accessToken() {
    if (this.token && this.token.expiresAt - 5 * 60e3 > this.now()) return this.token.access;
    const refresh = this.secret('ebayRefreshToken');
    if (!refresh) throw new EbayLoginNeeded('eBay needs you to sign in again: press "Sign in with eBay".');
    let r;
    try {
      r = await this.http(TOKEN_URL, { method: 'POST', read: true, headers: { Authorization: this.basic() }, form: { grant_type: 'refresh_token', refresh_token: refresh, scope: SCOPES.join(' ') } });
    } catch (e) {
      // Only a definite refusal means the sign-in is over; a network error or 5xx is tried again next time.
      if (e.status === 400 || e.status === 401) {
        const body = JSON.stringify(e.body || '');
        if (/invalid_grant|invalid_client|unauthorized_client/.test(body)) {
          this.setSecret('ebayRefreshToken', ''); this.token = null; this.onLoginNeeded();
          throw new EbayLoginNeeded(/invalid_client/.test(body) ? 'eBay refused the App ID or Cert ID. Check them, then sign in again.' : 'eBay sign-in has expired: press "Sign in with eBay" again.');
        }
      }
      throw e;
    }
    this.token = { access: r.access_token, expiresAt: this.now() + (Number(r.expires_in) || 7200) * 1000 };
    return this.token.access;
  }
  async get(url) {
    for (let attempt = 0; ; attempt++) {
      const access = await this.accessToken();
      try { return await this.http(url, { headers: { Authorization: `Bearer ${access}`, 'Accept-Language': 'en-GB' } }); }
      catch (e) {
        if (e.status === 401 && attempt === 0) { this.token = null; continue; }
        if (e.status === 403) throw new Error('eBay refused access to orders. Sign in again and approve "View your eBay orders".');
        throw e;
      }
    }
  }
  /** Orders modified at or after `since` (ms); everything eBay still has (two years) when since is null. */
  async orders(since) {
    const from = new Date(Math.max(since || 0, this.now() - HISTORY_MS)).toISOString();
    const field = since ? 'lastmodifieddate' : 'creationdate';
    const out = [];
    for (let offset = 0, page = 0; page < 500; page++) {
      const d = await this.get(`${ORDERS_URL}?filter=${field}:%5B${from}..%5D&limit=200&offset=${offset}`);
      for (const o of (d && d.orders) || []) out.push(mapOrder(o));
      offset += 200;
      if (!d || !d.orders || d.orders.length < 200 || offset >= (d.total || 0)) break;
    }
    return out;
  }
  async products() { return []; }   // listings come from orders; a catalogue read needs another scope
  async test() {
    const d = await this.get(`${ORDERS_URL}?limit=1`);
    return { ok: true, detail: `eBay seller account · ${d && d.total != null ? d.total : 0} orders in the last 90 days` };
  }
}

module.exports = { Ebay, mapOrder, EbayLoginNeeded, SCOPES, AUTH_URL, TOKEN_URL, APP_ID_RE, CERT_ID_RE, RUNAME_RE };
