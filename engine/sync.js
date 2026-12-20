'use strict';
// Keeps every connected platform's orders in the local store and spots new sales.
//
// First connection: the whole order history is fetched once (backfill). After that each platform is
// polled every POLL_MS for orders updated since the last sync (minus a 10-minute overlap, so nothing slips
// between pages). An order seen for the first time that was created in the last 24 hours, after the
// backfill, is a NEW SALE: it raises the desktop alert and the phone alert, once. An unpaid order is announced
// when it is paid. Each sync also compares an order with the stored copy, so a new refund, a return request or
// a cancellation is spotted the same way and reported once (settings.alerts.refunds turns those alerts off).
const { Products } = require('./products');
const { summarize, range } = require('./metrics');
const { sendPhone, eventText } = require('./alerts');
const { PLATFORMS, pence, normalize, isSale, economics } = require('./model');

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
      for (const o of Object.values(this.state[p].orders)) normalize(o);   // older copies gain refund fields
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
      const events = [];
      for (const o of got) {
        normalize(o);
        const prev = s.orders[o.key] || null;
        s.orders[o.key] = o;
        if (s.backfilled) events.push(...this.changes(prev, o, started));
      }
      if (!s.backfilled) this.log('info', `${p}: history loaded, ${got.length} orders`);
      s.backfilled = true; s.lastSync = started; s.error = null;
      if (this.now() - (s.catalogueAt || 0) > CATALOGUE_MS && c.products) {
        s.catalogue = await c.products().catch((e) => { this.log('warn', `${p} products: ${e.message}`); return s.catalogue || []; });
        s.catalogueAt = this.now();
      }
      this.store.save(`orders-${p}`, { ...s, running: undefined, error: undefined });
      for (const e of events.sort((a, b) => a.at - b.at)) await this.announce(e.order, { event: e });
    } catch (e) {
      s.error = e.message;
      this.log('warn', `${p} sync: ${e.message}`);
    } finally {
      s.running = false;
      this.emit('sync', this.connectionStatus());
      this.emit('data', { at: this.now() });
    }
  }
  /** What happened to an order between two syncs: [{ kind: 'sale'|'refund'|'return'|'cancel', amount, at, order }]. */
  changes(prev, o, now) {
    const out = [];
    const recent = (t) => now - t < NEW_WINDOW_MS;
    if (isSale(o) && !(prev && isSale(prev)) && recent(o.createdAt) && !(prev && prev.status === 'cancelled')) out.push({ kind: 'sale', amount: o.total, at: o.createdAt, order: o });
    if (prev && isSale(prev) && o.status === 'cancelled') out.push({ kind: 'cancel', amount: prev.gross || prev.total, at: o.updatedAt || now, order: o });
    if (isSale(o)) {
      const before = prev && isSale(prev) ? prev.refunded || 0 : 0;
      const last = o.refunds[o.refunds.length - 1];
      if (o.refunded > before && last && recent(last.at)) out.push({ kind: 'refund', amount: o.refunded - before, at: last.at, order: o });
      const open = (x) => x && (x.returnState === 'requested' || x.returnState === 'open');
      if (open(o) && !open(prev)) out.push({ kind: 'return', amount: 0, at: o.updatedAt || now, order: o });
    }
    return out;
  }
  async announce(o, { test = false, event = { kind: 'sale' } } = {}) {
    const kind = event.kind || 'sale';
    const t = eventText(o, { kind, amount: event.amount });
    const a = (this.settings() || {}).alerts || {};
    if (!test) {                                         // a test alert is sent but never stored in the feed
      this.feed.push({ t: this.now(), kind, key: o.key, platform: o.platform, number: o.number, total: kind === 'sale' ? o.total : event.amount || 0, title: t.title, body: t.body });
      this.feed = this.feed.slice(-100);
      this.store.save('feed', this.feed);
    }
    if (kind !== 'sale' && a.refunds === false) { this.emit('order-event', { key: o.key, kind, ...t, platform: o.platform, total: event.amount || 0, quiet: true }); return; }
    this.notify(o, t);
    this.emit(kind === 'sale' ? 'sale' : 'order-event', { key: o.key, kind, ...t, platform: o.platform, total: kind === 'sale' ? o.total : event.amount || 0 });
    await sendPhone(o, { settings: this.settings(), secret: this.secret, http: this.http, log: this.log, text: t }).catch(() => {});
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
    // The latest refunds made in the range, newest first, for the Refunds card.
    const recentRefunds = [];
    for (const o of this.allOrders()) {
      if (o.status === 'cancelled' || o.status === 'pending') continue;
      for (const x of o.refunds || []) if (x.at >= r.from && x.at <= r.to) recentRefunds.push({ at: x.at, amount: x.amount, kind: x.kind, key: o.key, platform: o.platform, number: o.number, title: (o.lines[(x.lines && x.lines[0] && x.lines[0].i) || 0] || o.lines[0] || {}).title || 'order', full: o.status === 'refunded' });
    }
    recentRefunds.sort((a, b) => b.at - a.at);
    return { range: r, rangeName, ...sum, previous: prev, recentRefunds: recentRefunds.slice(0, 8), feed: this.feed.slice(-30).reverse(), connections: this.connectionStatus() };
  }
  orders({ platform = null, from = 0, to = Infinity, q = '', limit = 500 } = {}) {
    const needle = String(q || '').toLowerCase(), post = this.postage();
    return this.allOrders()
      .filter((o) => (!platform || o.platform === platform) && o.createdAt >= from && o.createdAt <= to)
      .filter((o) => !needle || o.number.toLowerCase().includes(needle) || o.lines.some((l) => `${l.title} ${l.sku || ''}`.toLowerCase().includes(needle)))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      .map((o) => {
        const E = economics(o, { cost: (l) => this.products.costFor(o.platform, l), postage: post[o.platform] });
        const cogs = E.sale ? E.sale.cogs - E.refunds.reduce((a, r) => a + r.cogsBack, 0) : 0;
        return { ...o, cogs, econ: { gross: E.sale ? E.sale.gross : 0, refunded: E.refunds.reduce((a, r) => a + r.amount, 0), fees: E.sale ? E.sale.fees : E.lostFees ? E.lostFees.amount : 0, postage: E.sale ? E.sale.postage : 0, cogs, missingCost: E.sale ? E.sale.missing : 0, profit: E.profit, refunds: E.refunds } };
      });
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
      normalize(o);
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
