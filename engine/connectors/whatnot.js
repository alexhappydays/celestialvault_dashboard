'use strict';
// Whatnot: Seller API REST v2 (https://api.whatnot.com/seller-api/rest/v2), read-only, scope read:orders.
//
// Sign-in is a personal access token (wn_pat_tk_…) that the account owner makes on
// whatnot.com/dashboard/developer?tab=tokens. Buyer details need read:customers, which is not asked for.
//
// GET /orders has no date filter: it pages newest first (limit ≤ 50, next_cursor). The first load reads
// everything; later syncs read back until orders are two weeks older than the last sync, so recent
// cancellations are seen. Items come from GET /orders/{id}/items once per order and are cached.
//
// The API reports no fees, so fees are estimated with the seller's rates (UK default: 6.67% commission on
// the sale price + 2.42% + £0.25 processing on the order total, VAT on both). Orders carry feesEstimated.
const { pence } = require('../model');

const API = 'https://api.whatnot.com/seller-api/rest/v2';
const TOKEN_RE = /^wn_pat_tk_[\w-]{10,200}$/;
const LOOKBACK_MS = 14 * 86400e3;
const PACE_MS = 120;                       // Whatnot allows 10 requests a second
const DEFAULT_RATES = { commission: 6.67, processing: 2.42, fixed: 0.25, vat: true };

/** Estimated Whatnot fees in pence for one order. */
function estimateFees({ subtotal, total }, rates = DEFAULT_RATES) {
  if (total <= 0) return 0;
  const r = { ...DEFAULT_RATES, ...rates };
  const base = subtotal * (Number(r.commission) / 100) + total * (Number(r.processing) / 100) + Number(r.fixed) * 100;
  return Math.round(base * (r.vat ? 1.2 : 1));
}

const STATUS = { pending: 'pending', pending_fulfillment: 'paid', completed: 'paid', cancelled: 'cancelled', failed: 'cancelled' };

/** One Whatnot order (+ its items) -> the common Order shape. */
function mapOrder(o, items = [], rates) {
  const a = o.amounts || {};
  const subtotal = pence((a.subtotal && a.subtotal.amount) || 0);
  const discount = pence((a.applied_discount && a.applied_discount.amount) || 0);
  const shipping = pence((a.shipping && a.shipping.amount) || 0);
  const status = o.cancelled_at && STATUS[o.status] !== 'pending' ? 'cancelled' : STATUS[o.status] || 'pending';
  const gross = Math.max(0, subtotal - discount + shipping);   // tax the buyer paid is Whatnot's to remit, not a sale
  const total = status === 'cancelled' ? 0 : gross;
  const lines = items.map((i) => {
    const qty = Number(i.quantity) || 0;
    const p = i.purchased_item || {};
    return { sku: (p.sku || '').trim() || null, title: String(p.title || 'Whatnot item').slice(0, 200), productRef: i.product_id || null, variantRef: i.variant_id || i.product_id || null, qty: status === 'cancelled' ? 0 : qty, qtyOrdered: qty, unitPrice: pence((i.unit_price && i.unit_price.amount) || 0) };
  });
  const id = String(o.id);
  return {
    key: `whatnot:${id}`, platform: 'whatnot', id, number: id,
    createdAt: Date.parse(o.created_at || o.updated_at || 0) || 0, updatedAt: Date.parse(o.updated_at || o.created_at || 0) || 0,
    status, currency: (a.total && a.total.currency) || 'GBP', itemsGross: subtotal, discounts: discount, shipping, tax: 0,
    gross, total, refunded: 0, refunds: [], returnState: null,
    fulfilled: o.status === 'completed' ? true : o.status === 'pending_fulfillment' ? false : null,   // Whatnot's API reports cancellations, not refunds
    fees: status === 'cancelled' ? 0 : estimateFees({ subtotal: subtotal - discount, total: pence((a.total && a.total.amount) || 0) }, rates), feesEstimated: true,
    saleType: o.transaction_type || null, showId: o.show_id || null, lines,
    url: o.url && /^https:\/\/www\.whatnot\.com\//.test(o.url) ? o.url : null,
  };
}

class Whatnot {
  /** cfg() -> { rates }; secret('whatnotToken'); cache: { load(), save() } for order items. */
  constructor({ cfg, secret, cache, http, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    Object.assign(this, { cfg, secret, cacheStore: cache, http, now, sleep });
  }
  configured() { return !!this.secret('whatnotToken'); }
  async get(path) {
    try { return await this.http(`${API}${path}`, { headers: { Authorization: `Bearer ${this.secret('whatnotToken')}` } }); }
    catch (e) {
      if (e.status === 401) throw new Error('Whatnot refused the token: it has expired or been deleted. Make a new one with Orders read access.');
      if (e.status === 403) throw new Error('This Whatnot token cannot read orders: give it Orders read access.');
      throw e;
    } finally { await this.sleep(PACE_MS); }
  }
  async orders(since) {
    const cache = Object.assign({ items: {} }, this.cacheStore.load());
    const stopAt = since ? since - LOOKBACK_MS : -Infinity;
    const out = [];
    let cursor = null;
    for (let page = 0; page < 2000; page++) {
      const d = await this.get(`/orders?limit=50&reverse=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      let older = false;
      for (const o of (d && d.data) || []) {
        if (Date.parse(o.created_at || 0) < stopAt) { older = true; break; }
        const id = String(o.id);
        if (!cache.items[id] && o.status !== 'failed') {
          const items = [];
          let c = null;
          for (let p = 0; p < 20; p++) {
            const r = await this.get(`/orders/${encodeURIComponent(id)}/items?limit=50${c ? `&cursor=${encodeURIComponent(c)}` : ''}`);
            items.push(...((r && r.data) || [])); c = r && r.next_cursor; if (!c) break;
          }
          cache.items[id] = items.map((i) => ({ product_id: i.product_id, variant_id: i.variant_id, quantity: i.quantity, unit_price: i.unit_price, purchased_item: i.purchased_item ? { title: i.purchased_item.title, sku: i.purchased_item.sku } : null }));
        }
        out.push(mapOrder(o, cache.items[id] || [], (this.cfg() || {}).rates));
      }
      cursor = d && d.next_cursor;
      if (older || !cursor) break;
      if (page % 10 === 9) this.cacheStore.save(cache);     // a long first load keeps its progress
    }
    this.cacheStore.save(cache);
    return out;
  }
  async products() { return []; }
  async test() {
    const me = await this.get('/users/me');
    const cur = me && me.seller_currency;
    return { ok: true, detail: `Whatnot · @${(me && me.username) || 'seller'}${cur && cur !== 'GBP' ? ` · sells in ${cur}, totals are shown as £` : ''}` };
  }
}

module.exports = { Whatnot, mapOrder, estimateFees, TOKEN_RE, DEFAULT_RATES };
