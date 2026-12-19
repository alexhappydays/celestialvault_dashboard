'use strict';
// Keeps every connected platform's orders in the local store and spots new sales.
//
// First connection: the whole order history is fetched once (backfill). After that each platform is
// polled every POLL_MS for orders updated since the last sync (minus a 10-minute overlap, so nothing slips
// between pages). An order seen for the first time that was created in the last 24 hours, after the
// backfill, is a NEW SALE: it raises the desktop alert and the phone alert, once.
const { Products } = require('./products');
const { summarize, range } = require('./metrics');
const { sendPhone, saleText } = require('./alerts');
const { PLATFORMS, pence } = require('./model');

const POLL_MS = 60e3;
const OVERLAP_MS = 10 * 60e3;
const NEW_WINDOW_MS = 24 * 3600e3;
const CATALOGUE_MS = 6 * 3600e3;

class SalesEngine {
  /**
   * connectors: { platform: connector } (configured(), orders(since), products(), test());
   * store; settings() / saveSettings(); secret(name); http; notify(order, text) for desktop alerts;
   * emit(type, data) to the window; log; now.
   */
  constructor({ connectors, store, settings, secret, http, notify = () => {}, emit = () => {}, log = () => {}, now = Date.now }) {
    Object.assign(this, { connectors, store, settings, secret, http, notify, emit, log, now });
    this.state = {};
    for (const p of Object.keys(connectors)) {
      const s = store.load(`orders-${p}`, null);
      this.state[p] = s && s.v === 1 ? s : { v: 1, orders: {}, lastSync: null, backfilled: false, catalogue: [], catalogueAt: 0 };
      this.state[p].running = false; this.state[p].error = null;
    }
    this.products = new Products(store.load('products', {}));
    this.feed = store.load('feed', []).slice(-100);
    this.timer = null;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.syncAll().catch(() => {}), POLL_MS);
    if (this.timer.unref) this.timer.unref();
    this.syncAll().catch(() => {});
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  async syncAll() { await Promise.all(Object.keys(this.connectors).map((p) => this.sync(p))); }
  /** One platform; never two at once. */
  async sync(p) {
    const c = this.connectors[p], s = this.state[p];
    if (!c || s.running || !c.configured()) return;
    s.running = true;                                   // claimed before any await
    const started = this.now();
    this.emit('sync', this.connectionStatus());
    try {
      const since = s.backfilled && s.lastSync ? s.lastSync - OVERLAP_MS : null;
      const got = await c.orders(since);
      const fresh = [];
      for (const o of got) {
        const known = !!s.orders[o.key];
        s.orders[o.key] = o;
        if (!known && s.backfilled && started - o.createdAt < NEW_WINDOW_MS && o.status !== 'cancelled') fresh.push(o);
      }
      if (!s.backfilled) this.log('info', `${p}: history loaded, ${got.length} orders`);
      s.backfilled = true; s.lastSync = started; s.error = null;
      if (this.now() - (s.catalogueAt || 0) > CATALOGUE_MS && c.products) {
        s.catalogue = await c.products().catch((e) => { this.log('warn', `${p} products: ${e.message}`); return s.catalogue || []; });
        s.catalogueAt = this.now();
      }
      this.store.save(`orders-${p}`, { ...s, running: undefined, error: undefined });
      for (const o of fresh.sort((a, b) => a.createdAt - b.createdAt)) await this.announce(o);
    } catch (e) {
      s.error = e.message;
      this.log('warn', `${p} sync: ${e.message}`);
    } finally {
      s.running = false;
      this.emit('sync', this.connectionStatus());
      this.emit('data', { at: this.now() });
    }
  }
  async announce(o, { test = false } = {}) {
    const t = saleText(o);
    if (!test) {                                         // a test alert is sent but never stored in the feed
      this.feed.push({ t: this.now(), key: o.key, platform: o.platform, number: o.number, total: o.total, title: t.title, body: t.body });
      this.feed = this.feed.slice(-100);
      this.store.save('feed', this.feed);
    }
    this.notify(o, t);
    this.emit('sale', { key: o.key, ...t, platform: o.platform, total: o.total });
    await sendPhone(o, { settings: this.settings(), secret: this.secret, http: this.http, log: this.log }).catch(() => {});
  }

  /* ------------------------------------------------------------------ queries for the window */
  allOrders() { return Object.values(this.state).flatMap((s) => Object.values(s.orders)); }
  postage() {
    const s = this.settings() || {}, out = {};
    for (const p of Object.keys(PLATFORMS)) { const v = s.postage && s.postage[p]; out[p] = v == null || v === '' ? 0 : pence(v); }
    return out;
  }
  dashboard({ rangeName = '30d', from = null, to = null } = {}) {
    const r = from != null ? { from, to: to ?? this.now() } : range(rangeName, this.now());
    const sum = summarize(this.allOrders(), { ...r, products: this.products, postage: this.postage() });
    const prevLen = r.to - r.from;
    const prev = rangeName !== 'all' && r.from > 0 ? summarize(this.allOrders(), { from: r.from - prevLen, to: r.from - 1, products: this.products, postage: this.postage() }).total : null;
    return { range: r, rangeName, ...sum, previous: prev, feed: this.feed.slice(-30).reverse(), connections: this.connectionStatus() };
  }
  orders({ platform = null, from = 0, to = Infinity, q = '', limit = 500 } = {}) {
    const needle = String(q || '').toLowerCase();
    return this.allOrders()
      .filter((o) => (!platform || o.platform === platform) && o.createdAt >= from && o.createdAt <= to)
      .filter((o) => !needle || o.number.toLowerCase().includes(needle) || o.lines.some((l) => `${l.title} ${l.sku || ''}`.toLowerCase().includes(needle)))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      .map((o) => ({ ...o, cogs: o.lines.reduce((a, l) => { const c = this.products.costFor(o.platform, l); return c == null ? a : a + c * Math.max(0, l.qty); }, 0) }));
  }
  productTable() {
    const listings = Object.values(this.state).flatMap((s) => s.catalogue || []);
    return this.products.table(listings, this.allOrders());
  }
  saveProducts() { this.store.save('products', this.products.toJSON()); this.emit('data', { at: this.now() }); }
  connectionStatus() {
    const out = {};
    for (const [p, c] of Object.entries(this.connectors)) {
      const s = this.state[p];
      out[p] = { label: PLATFORMS[p].label, configured: c.configured(), running: s.running, lastSync: s.lastSync, backfilled: s.backfilled, error: s.error, orders: Object.keys(s.orders).length, needsLogin: !!(c.needsLogin && c.needsLogin()), imported: Object.values(s.orders).filter((o) => o.source === 'csv').length, lastImport: s.lastImport || null };
    }
    return out;
  }
  /** Orders from a file (e.g. a TikTok Seller Center export). Merged by order id; never announced as new sales. */
  importOrders(p, orders) {
    const s = this.state[p];
    if (!s) throw new Error('unknown platform');
    let added = 0, updated = 0;
    for (const o of orders) {
      if (o.platform !== p || !o.key) continue;
      if (s.orders[o.key]) {
        if (s.orders[o.key].source !== 'csv') continue;   // an order the live connection already holds wins
        updated++;
      } else added++;
      s.orders[o.key] = o;
    }
    s.lastImport = this.now();
    this.store.save(`orders-${p}`, { ...s, running: undefined, error: undefined });
    this.emit('sync', this.connectionStatus());
    this.emit('data', { at: this.now() });
    return { added, updated, total: Object.keys(s.orders).length };
  }
  /** Forgets a platform's stored orders (after disconnecting it). */
  reset(p) {
    this.state[p] = { v: 1, orders: {}, lastSync: null, backfilled: false, catalogue: [], catalogueAt: 0, running: false, error: null };
    this.store.save(`orders-${p}`, this.state[p]);
    this.emit('data', { at: this.now() });
  }
}

module.exports = { SalesEngine, POLL_MS, OVERLAP_MS, NEW_WINDOW_MS };
