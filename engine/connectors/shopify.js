'use strict';
// Shopify: Admin GraphQL API, read-only.
//
// Sign-in (since 1 Jan 2026 new custom apps are made in Shopify's Dev Dashboard): the app's Client ID and
// Client Secret are exchanged for an access token with the client-credentials grant
// (POST https://{shop}.myshopify.com/admin/oauth/access_token). Tokens expire; a new one is fetched when
// needed. Scopes needed: read_orders, read_all_orders (full history; without it Shopify returns 60 days), read_products, plus Level 1 protected customer data access (no customer fields).
const { pence } = require('../model');

const API_VERSION = '2026-10';
const SHOP_RE = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/;

const ORDERS_QUERY = `query Orders($first: Int!, $after: String, $q: String) {
  orders(first: $first, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt updatedAt cancelledAt test displayFinancialStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      totalShippingPriceSet { shopMoney { amount } }
      totalTaxSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      currentTotalDiscountsSet { shopMoney { amount } }
      lineItems(first: 100) { nodes { sku name quantity currentQuantity variant { id sku } product { id title } originalUnitPriceSet { shopMoney { amount } } } }
      transactions(first: 50) { kind status fees { amount { amount } } }
    }
  }
}`;
const PRODUCTS_QUERY = `query Products($first: Int!, $after: String) {
  products(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id title status variants(first: 100) { nodes { id title sku } } }
  }
}`;

/** Normalises the shop domain the user typed ("celestialvault", "x.myshopify.com", a URL). */
function shopDomain(input) {
  let s = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (s && !s.includes('.')) s = `${s}.myshopify.com`;
  if (!SHOP_RE.test(s)) throw new Error('enter your store\'s myshopify.com address (Settings › Domains in Shopify shows it, e.g. abc123-xy.myshopify.com)');
  return s;
}

const numericId = (gid) => String(gid || '').split('/').pop();
const STATUS = { PAID: 'paid', PARTIALLY_REFUNDED: 'partially_refunded', REFUNDED: 'refunded', VOIDED: 'cancelled', EXPIRED: 'cancelled', PENDING: 'pending', AUTHORIZED: 'pending', PARTIALLY_PAID: 'pending' };

/** One Shopify GraphQL order node -> the common Order shape. */
function mapOrder(n, shop) {
  const fin = String(n.displayFinancialStatus || '').toUpperCase();
  let status = STATUS[fin] || 'paid';
  if (n.cancelledAt && status !== 'refunded') status = 'cancelled';
  let fees = 0;
  for (const t of n.transactions || []) if (String(t.status).toUpperCase() === 'SUCCESS') for (const f of t.fees || []) fees += pence(f.amount && f.amount.amount);
  const lines = ((n.lineItems && n.lineItems.nodes) || []).map((l) => ({
    sku: (l.sku || (l.variant && l.variant.sku) || '').trim() || null,
    title: String(l.name || (l.product && l.product.title) || '').slice(0, 200),
    productRef: l.product ? numericId(l.product.id) : null,
    variantRef: l.variant ? numericId(l.variant.id) : null,
    qty: Number.isFinite(l.currentQuantity) ? l.currentQuantity : l.quantity,
    qtyOrdered: l.quantity,
    unitPrice: pence(l.originalUnitPriceSet && l.originalUnitPriceSet.shopMoney.amount),
  }));
  const id = numericId(n.id);
  const store = shop ? shop.replace(/\.myshopify\.com$/, '') : null;
  return {
    key: `shopify:${id}`, platform: 'shopify', id, number: n.name,
    createdAt: Date.parse(n.createdAt), updatedAt: Date.parse(n.updatedAt || n.createdAt), status,
    currency: (n.currentTotalPriceSet && n.currentTotalPriceSet.shopMoney.currencyCode) || 'GBP',
    itemsGross: lines.reduce((a, l) => a + l.unitPrice * l.qtyOrdered, 0),
    discounts: pence(n.currentTotalDiscountsSet && n.currentTotalDiscountsSet.shopMoney.amount),
    shipping: pence(n.totalShippingPriceSet && n.totalShippingPriceSet.shopMoney.amount),
    tax: pence(n.totalTaxSet && n.totalTaxSet.shopMoney.amount),
    total: pence(n.currentTotalPriceSet && n.currentTotalPriceSet.shopMoney.amount),
    refunded: pence(n.totalRefundedSet && n.totalRefundedSet.shopMoney.amount),
    fees, lines, test: !!n.test,
    url: store ? `https://admin.shopify.com/store/${store}/orders/${id}` : null,
  };
}

class Shopify {
  /** cfg(): { shop, clientId }; secret(): client secret; http: makeHttp() */
  constructor({ cfg, secret, http, now = Date.now }) {
    Object.assign(this, { cfg, secret, http, now });
    this.token = null; this.tokenExp = 0;
    this.id = 'shopify';
  }
  configured() { const c = this.cfg() || {}; return !!(c.shop && c.clientId && this.secret()); }
  async accessToken(force = false) {
    if (!force && this.token && this.now() < this.tokenExp - 5 * 60e3) return this.token;
    const c = this.cfg() || {};
    const shop = shopDomain(c.shop);
    const r = await this.http(`https://${shop}/admin/oauth/access_token`, { method: 'POST', body: { grant_type: 'client_credentials', client_id: c.clientId, client_secret: this.secret() }, read: true, retries: 1 });
    if (!r || !r.access_token) throw new Error('Shopify did not return an access token: check the Client ID and Secret, and that the app is installed on your store');
    this.token = r.access_token;
    this.tokenExp = this.now() + (Number(r.expires_in) > 0 ? Number(r.expires_in) * 1000 : 3600e3);
    this.scopes = String(r.scope || '');
    return this.token;
  }
  async gql(query, variables) {
    const shop = shopDomain((this.cfg() || {}).shop);
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken(attempt > 0);
      let r;
      try { r = await this.http(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, { method: 'POST', headers: { 'X-Shopify-Access-Token': token }, body: { query, variables }, read: true }); }
      catch (e) { if (e.status === 401 && attempt === 0) continue; throw e; }
      const errs = r && r.errors;
      if (errs && errs.some((e) => e.extensions && e.extensions.code === 'THROTTLED') && attempt < 5) { await new Promise((res) => setTimeout(res, 2000)); continue; }
      if (errs && errs.length) {
        const m = errs.map((e) => e.message).join('; ');
        if (/not approved to access|protected customer data/i.test(m)) throw new Error('Shopify needs the app approved for customer data first: Dev Dashboard › Celestial Vault Sales › Settings › Protected customer data access › Manage › select Level 1 "Customer data" (no names, emails or addresses needed). Then quit the app from the tray, start it again and press Save & connect.');
        throw new Error(/access denied|read_all_orders|scope/i.test(m) ? `Shopify refused: ${m}. Give the app the read_orders, read_all_orders and read_products scopes, release a version and reinstall it.` : `Shopify: ${m.slice(0, 300)}`);
      }
      return r.data;
    }
  }
  /** Every order updated at or after `since` (ms), or all orders when since is null. */
  async orders(since) {
    const shop = shopDomain((this.cfg() || {}).shop);
    const q = since ? `updated_at:>='${new Date(since).toISOString()}'` : null;
    const out = [];
    let after = null;
    for (let page = 0; page < 500; page++) {
      const d = await this.gql(ORDERS_QUERY, { first: 100, after, q });
      for (const n of d.orders.nodes) { const o = mapOrder(n, shop); if (!o.test) out.push(o); }
      if (!d.orders.pageInfo.hasNextPage) break;
      after = d.orders.pageInfo.endCursor;
    }
    return out;
  }
  /** Product catalogue: [{ ref, platform, productRef, variantRef, sku, title }] */
  async products() {
    const out = [];
    let after = null;
    for (let page = 0; page < 200; page++) {
      const d = await this.gql(PRODUCTS_QUERY, { first: 100, after });
      for (const p of d.products.nodes) for (const v of p.variants.nodes) {
        const variant = v.title && v.title !== 'Default Title' ? ` · ${v.title}` : '';
        out.push({ ref: `shopify:${numericId(v.id)}`, platform: 'shopify', productRef: numericId(p.id), variantRef: numericId(v.id), sku: (v.sku || '').trim() || null, title: `${p.title}${variant}`.slice(0, 200), status: p.status });
      }
      if (!d.products.pageInfo.hasNextPage) break;
      after = d.products.pageInfo.endCursor;
    }
    return out;
  }
  /** Connection check for the setup screen. */
  async test() {
    const d = await this.gql('query { shop { name currencyCode ianaTimezone } }', {});
    return { ok: true, detail: `${d.shop.name} · ${d.shop.currencyCode} · ${d.shop.ianaTimezone}`, scopes: this.scopes };
  }
}

module.exports = { Shopify, mapOrder, shopDomain, API_VERSION, ORDERS_QUERY };
