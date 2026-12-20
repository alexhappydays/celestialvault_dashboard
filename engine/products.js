'use strict';
// One product list across every platform, so costs and totals line up.
//
// A "group" is one real-world product: { id, name, sku, cost (pence per unit, or null), members: [ref] }.
// A listing ref is '<platform>:<variant or listing id>'. An order line finds its group by, in order:
// 1. an explicit member ref (you matched it), 2. its SKU (same SKU everywhere = same product),
// 3. nothing (unmatched: shown so you can match it or enter a cost).
// Matching suggestions are by title similarity; nothing is merged until you confirm.

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['the', 'a', 'and', 'of', 'for', 'with', 'new', 'sealed', 'pokemon', 'single', 'x']);
const tokens = (s) => new Set(norm(s).split(' ').filter((t) => t && !STOP.has(t)));
/** Jaccard similarity of title words (0..1). */
function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let i = 0;
  for (const t of A) if (B.has(t)) i++;
  return i / (A.size + B.size - i);
}

/** The line's listing ref (variant id when known, else the product id). */
const lineRef = (platform, l) => `${platform}:${l.variantRef || l.productRef || norm(l.title).slice(0, 60)}`;

class Products {
  constructor(state = {}) {
    this.groups = state.groups && typeof state.groups === 'object' ? state.groups : {};
    this.seq = Number(state.seq) || 0;
    this.index();
  }
  toJSON() { return { groups: this.groups, seq: this.seq }; }
  index() {
    this.byRef = new Map(); this.bySku = new Map();
    for (const g of Object.values(this.groups)) {
      for (const r of g.members) this.byRef.set(r, g.id);
      if (g.sku) this.bySku.set(g.sku.toUpperCase(), g.id);
    }
  }
  /** Group for a listing, or null. */
  groupFor(ref, sku) {
    const id = this.byRef.get(ref) || (sku ? this.bySku.get(String(sku).toUpperCase()) : null);
    return id ? this.groups[id] : null;
  }
  costFor(platform, line) { const g = this.groupFor(lineRef(platform, line), line.sku); return g && Number.isInteger(g.cost) ? g.cost : null; }

  create({ name, sku = null, cost = null, members = [] }) {
    const id = `g${++this.seq}`;
    this.groups[id] = { id, name: String(name).slice(0, 200), sku: sku ? String(sku).trim().toUpperCase().slice(0, 64) : null, cost: cost == null ? null : Math.round(cost), members: [] };
    for (const m of members) this.assign(m, id);
    this.index();
    return this.groups[id];
  }
  /** Moves a listing into a group (out of any other group). */
  assign(ref, id) {
    if (!this.groups[id]) throw new Error('unknown product');
    for (const g of Object.values(this.groups)) g.members = g.members.filter((r) => r !== ref);
    this.groups[id].members.push(ref);
    this.dropEmpty(); this.index();
  }
  unassign(ref) { for (const g of Object.values(this.groups)) g.members = g.members.filter((r) => r !== ref); this.dropEmpty(); this.index(); }
  update(id, { name, sku, cost }) {
    const g = this.groups[id];
    if (!g) throw new Error('unknown product');
    if (name != null) g.name = String(name).slice(0, 200);
    if (sku !== undefined) g.sku = sku ? String(sku).trim().toUpperCase().slice(0, 64) : null;
    if (cost !== undefined) g.cost = cost == null ? null : Math.max(0, Math.round(cost));
    this.index();
    return g;
  }
  dropEmpty() { for (const [id, g] of Object.entries(this.groups)) if (!g.members.length && g.cost == null && !g.sku) delete this.groups[id]; }

  /**
   * Builds the table the Products screen shows from the platforms' catalogues and order lines:
   * every listing once, with its group, units sold and revenue, plus suggested matches.
   * listings: [{ ref, platform, sku, title }]; orders: Order[]
   */
  table(listings, orders) {
    const rows = new Map();
    const add = (ref, platform, sku, title) => { if (!rows.has(ref)) rows.set(ref, { ref, platform, sku: sku || null, title, units: 0, returned: 0, revenue: 0 }); return rows.get(ref); };
    for (const l of listings) add(l.ref, l.platform, l.sku, l.title);
    for (const o of orders) {
      if (o.status === 'cancelled' || o.status === 'pending') continue;
      for (const l of o.lines) {
        const r = add(lineRef(o.platform, l), o.platform, l.sku, l.title);
        const sold = Math.max(0, l.qtyOrdered ?? l.qty), kept = Math.max(0, Math.min(sold, l.qty));
        r.units += sold; r.returned += sold - kept; r.revenue += l.unitPrice * kept;   // units sold; revenue kept after refunds
        if (!r.sku && l.sku) r.sku = l.sku;
      }
    }
    const list = [...rows.values()];
    for (const r of list) { const g = this.groupFor(r.ref, r.sku); r.group = g ? g.id : null; }
    // Suggestions: an unmatched listing whose title is close to a group's name or to a listing on another platform.
    const suggestions = [];
    const unmatched = list.filter((r) => !r.group);
    for (const r of unmatched) {
      let best = null;
      for (const g of Object.values(this.groups)) { const s = similarity(r.title, g.name); if (s >= 0.5 && (!best || s > best.score)) best = { ref: r.ref, group: g.id, score: s }; }
      for (const o of list) if (o.platform !== r.platform && o.ref !== r.ref) { const s = similarity(r.title, o.title); if (s >= 0.6 && (!best || s > best.score)) best = { ref: r.ref, with: o.ref, group: o.group, score: s }; }
      if (best) suggestions.push({ ...best, score: +best.score.toFixed(2) });
    }
    return { rows: list, groups: Object.values(this.groups), suggestions };
  }
}

module.exports = { Products, similarity, lineRef, norm };
