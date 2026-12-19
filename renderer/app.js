// Celestial Vault Sales: the window. Plain ES modules, no framework.
// Rules (from AXIOM): inputs are built once per screen and never rebuilt by a refresh; a refresh only
// updates text and charts. Untrusted text (product titles) only ever goes in through textContent.
const cv = window.cv;
const $ = (s, r = document) => r.querySelector(s);

import { gbp, gbp0, delta, ago, niceMax } from './format.js';

function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...kids) { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); for (const k of kids) if (k != null) el.append(k); return el; }
const ICONS = {
  overview: 'M3 13h7V3H3zm0 8h7v-6H3zm11 0h7V11h-7zm0-18v6h7V3z', orders: 'M7 4h10l1 4H6zm-1 6h12v10H6zm3 3v2h6v-2z',
  products: 'M12 2 3 7v10l9 5 9-5V7zm0 2.3L18.7 8 12 11.7 5.3 8zM5 9.7l6 3.3v6.6l-6-3.3zm14 0v6.6l-6 3.3v-6.6z',
  connections: 'M10.6 13.4a4 4 0 0 1 0-5.6l3-3a4 4 0 0 1 5.6 5.6l-1.5 1.5-1.4-1.4 1.5-1.5a2 2 0 0 0-2.8-2.8l-3 3a2 2 0 0 0 0 2.8zm2.8-2.8a4 4 0 0 1 0 5.6l-3 3a4 4 0 0 1-5.6-5.6l1.5-1.5 1.4 1.4-1.5 1.5a2 2 0 0 0 2.8 2.8l3-3a2 2 0 0 0 0-2.8z',
  settings: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.4-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.3 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.4 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.3-2.6a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z',
  sync: 'M12 4V1L8 5l4 4V6a6 6 0 0 1 6 6 6 6 0 0 1-.7 2.8l1.5 1.5A8 8 0 0 0 12 4zm0 14a6 6 0 0 1-6-6 6 6 0 0 1 .7-2.8L5.2 7.7A8 8 0 0 0 12 20v3l4-4-4-4z',
};
const icon = (n, cls = '') => s('svg', { viewBox: '0 0 24 24', fill: 'currentColor', class: cls }, s('path', { d: ICONS[n] }));
function toast(msg, kind = '') { const t = h(`div.toast${kind ? '.' + kind : ''}`, msg); $('#toasts').append(t); setTimeout(() => t.remove(), kind === 'sale' ? 8000 : 4200); }
async function call(ch, arg) { try { return await cv.invoke(ch, arg); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'err'); throw e; } }
const pl = (p, P) => h('span.dot', { style: { background: (P[p] || {}).color || 'var(--ink3)' } });

/** A soft two-note chime (no audio files). */
function chime() {
  try {
    const ac = new AudioContext();
    [[880, 0], [1318.5, 0.13]].forEach(([f, t0]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ac.currentTime + t0);
      g.gain.exponentialRampToValueAtTime(0.18, ac.currentTime + t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t0 + 0.9);
      o.connect(g).connect(ac.destination); o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + 1);
    });
    setTimeout(() => ac.close(), 1500);
  } catch { /* no audio device */ }
}

/* ------------------------------------------------------------------ state + routing */
const S = { app: null, view: 'overview', range: '30d', dash: null, newKeys: new Set() };
const VIEWS = [['overview', 'Overview'], ['orders', 'Orders'], ['products', 'Products'], ['connections', 'Connections'], ['settings', 'Settings']];
const built = {};

function nav() {
  const n = $('#nav');
  n.replaceChildren(...VIEWS.map(([id, label]) => h(`button${S.view === id ? '.on' : ''}`, { onclick: () => go(id), dataset: { v: id } }, label)));
}
function go(id) {
  S.view = id; nav();
  $('#title').textContent = VIEWS.find((v) => v[0] === id)[1];
  if (id !== 'overview' && id !== 'orders') $('#subtitle').textContent = '';
  const v = $('#view');
  if (!built[id]) built[id] = BUILD[id]();
  v.replaceChildren(built[id].el);
  topActions();
  built[id].refresh && built[id].refresh();
}
function topActions() {
  const box = $('#topActions');
  const kids = [];
  if (S.view === 'overview' || S.view === 'orders') kids.push(rangeSeg);
  kids.push(syncBtn);
  box.replaceChildren(...kids);
}
const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['mtd', 'This month'], ['ytd', 'This year'], ['all', 'All time']];
const rangeSeg = h('div.tabs', ...RANGES.map(([id, l]) => h('button', { dataset: { r: id }, onclick: () => { S.range = id; markRange(); refreshData(); } }, l)));
function markRange() { rangeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.r === S.range)); }
const syncBtn = h('button.btn.ghost', { onclick: async () => { syncBtn.disabled = true; syncBtn.firstChild.classList.add('spin'); try { await call('sync:now', {}); toast('Synced', 'ok'); } catch { /* shown */ } finally { syncBtn.disabled = false; syncBtn.firstChild.classList.remove('spin'); } } }, icon('sync'), 'Sync now');

async function refreshData() {
  try { S.dash = await cv.invoke('dash:get', { rangeName: S.range }); } catch { return; }
  sideStatus();
  const sub = S.dash.range.from > 0 ? `${new Date(S.dash.range.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} – now · UK time` : 'All time · UK time';
  $('#subtitle').textContent = S.view === 'overview' || S.view === 'orders' ? sub : '';
  if (built[S.view] && built[S.view].refresh) built[S.view].refresh();
}
function sideStatus() {
  const c = (S.dash && S.dash.connections) || (S.app && S.app.connections) || {};
  const P = S.app.platforms;
  $('#sideStatus').replaceChildren(h('div.lbl', 'Platforms'), ...Object.entries(c).map(([p, x]) => h('div.pf', h('span.dot', { style: { background: x.configured ? (x.error ? 'var(--dn)' : P[p].color) : 'var(--raise2)' } }), x.label, h('small', x.running ? 'syncing…' : x.error ? 'error' : x.configured ? (x.lastSync ? ago(x.lastSync) : 'waiting') : 'not set'))));
}

/* ------------------------------------------------------------------ OVERVIEW */
function buildOverview() {
  const fig = () => h('b.fig', '—');
  const hero = { id: 'sales', b: fig(), sm: h('small') };
  const stat = (id, label) => { const k = { id, b: fig(), sm: h('small') }; k.el = h('li.stat', h('span.lab', label), k.b, k.sm); return k; };
  const K = [hero, stat('profit', 'Profit'), stat('orders', 'Orders'), stat('units', 'Units sold'), stat('fees', 'Platform fees')];
  const chartBox = h('div.chartbox'), legend = h('div.legend');
  const splitBox = h('div'), feedBox = h('div.feed'), topBox = h('div'), wfBox = h('div');
  const emptyCta = h('div.note.info.lead', 'No platform is connected yet. Connect Shopify to load your sales.', h('button.btn.primary', { onclick: () => go('connections') }, 'Connect Shopify'));
  const sect = (title, extra, body) => h('section.block', h('header', h('h2', title), h('span.grow'), extra), body);
  const el = h('div',
    emptyCta,
    h('div.headline', h('div.hero', h('span.lab', 'Sales'), hero.b, hero.sm), h('ul.stats', K.slice(1).map((k) => k.el))),
    h('div.cols.a', sect('Sales over time', legend, chartBox), sect('By platform', null, splitBox)),
    h('div.cols.b', sect('Top products', h('small', 'by revenue'), topBox),
      h('div.stack', sect('Live sales', h('small', 'checked every minute'), feedBox), sect('Where the money went', null, wfBox))));
  let lastDays = null;
  new ResizeObserver(() => { if (lastDays) chartBox.replaceChildren(barChart(lastDays, S.app.platforms, chartBox.clientWidth)); }).observe(chartBox);
  function refresh() {
    const D = S.dash; if (!D) return;
    const P = S.app.platforms;
    emptyCta.hidden = Object.values(D.connections).some((c) => c.configured);
    const T = D.total, prev = D.previous;
    const vals = { sales: [gbp(T.sales), T.sales, prev && prev.sales], profit: [gbp0(T.profit), T.profit, prev && prev.profit], orders: [String(T.orders), T.orders, prev && prev.orders], units: [String(T.units), T.units, prev && prev.units], fees: [gbp0(T.fees), T.fees, prev && prev.fees] };
    const showDelta = S.range !== 'all';
    for (const k of K) {
      const [txt, cur, pv] = vals[k.id];
      k.b.textContent = txt;
      const d = showDelta ? delta(cur, pv) : null;
      const sub = k.id === 'sales' ? `${T.orders ? `${gbp(Math.round(T.sales / T.orders))} average order` : 'no orders yet'}` : k.id === 'profit' ? (T.sales ? `${((T.profit / T.sales) * 100).toFixed(0)}% margin` : '') : k.id === 'fees' ? (T.sales ? `${((T.fees / T.sales) * 100).toFixed(1)}% of sales` : '') : k.id === 'units' ? (T.refunded ? `${gbp(T.refunded)} refunded` : 'no refunds') : '';
      const good = k.id === 'fees' ? -d : d;
      k.sm.replaceChildren(d == null ? '' : h(`span.d.${good >= 0 ? 'up' : 'dn'}`, `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(0)}%`), sub);
    }
    legend.replaceChildren(...Object.entries(P).map(([p, x]) => h('span', h('span.dot', { style: { background: x.color } }), x.label)));
    lastDays = D.byDay;
    chartBox.replaceChildren(barChart(D.byDay, P, chartBox.clientWidth));
    splitBox.replaceChildren(split(D.byPlatform, T, P, D.connections));
    topBox.replaceChildren(D.topProducts.length ? h('table', h('thead', h('tr', h('th', 'Product'), h('th', 'Sold on'), h('th.r', 'Units'), h('th.r', 'Revenue'))), h('tbody', ...D.topProducts.slice(0, 8).map((t) => h('tr', h('td', h('div.t', t.name), t.sku ? h('small', t.sku) : null), h('td', ...t.platforms.map((p) => h('span.badge', h('span.dot', { style: { background: P[p].color } }), P[p].label))), h('td.r', String(t.units)), h('td.r', gbp(t.revenue))))))
      : h('div.empty', 'No sales in this period.'));
    feedBox.replaceChildren(...(D.feed.length ? D.feed.map((f) => h(`div.it${S.newKeys.has(f.key) ? '.new' : ''}`, h('span.amt.num', gbp(f.total)), h('span.when', ago(f.t)), h('small', f.body), h('span.who', pl(f.platform, P), (P[f.platform] || {}).label || ''))) : [h('div.empty', 'New sales appear here within a minute, with a chime and a notification.')]));
    const missing = T.missingCost;
    wfBox.replaceChildren(h('div.waterfall',
      h('div', h('span', 'Sales'), h('span.num', gbp(T.sales))),
      h('div', h('span', 'Platform and payment fees'), h('span.num', `−${gbp(T.fees)}`)),
      h('div', h('span', 'Your postage'), h('span.num', `−${gbp(T.postage)}`)),
      h('div', h('span', 'Cost of goods'), h('span.num', `−${gbp(T.cogs)}`)),
      h('div.total', h('span', 'Profit'), h(`span.num${T.profit < 0 ? '.dn' : ''}`, gbp(T.profit)))),
    (D.byPlatform.whatnot || {}).orders ? h('div.note.info', 'Whatnot fees are estimated from your fee rates (Connections › Whatnot).') : null,
    T.feesPending ? h('div.note', `${T.feesPending} TikTok order${T.feesPending === 1 ? ' is' : 's are'} not settled yet, so ${T.feesPending === 1 ? 'its' : 'their'} fees are not counted yet.`) : null,
    missing ? h('div.note', `${missing} unit${missing === 1 ? '' : 's'} sold have no item cost yet, so profit reads high.`, h('button.btn', { onclick: () => go('products') }, 'Add costs')) : null,
    !Object.values(S.app.settings.postage).some((v) => v !== '' && v != null) ? h('div.note.info', 'Add what postage costs you per order to include it.', h('button.btn', { onclick: () => go('settings') }, 'Set postage')) : null);
  }
  return { el, refresh };
}
/** Long ranges are drawn by week (over 92 days) or by month (over 400 days). */
export function bucket(days) {
  if (days.length <= 92) return days.map((d) => ({ ...d, label: d.day }));
  const byMonth = days.length > 400;
  const out = new Map();
  for (const d of days) {
    const t = new Date(`${d.day}T12:00:00Z`);
    const key = byMonth ? d.day.slice(0, 7) : new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86400e3).toISOString().slice(0, 10);
    const b = out.get(key) || { day: byMonth ? `${key}-01` : key, label: key, unit: byMonth ? 'month' : 'week', sales: {}, profit: 0, orders: 0 };
    for (const [p, v] of Object.entries(d.sales)) b.sales[p] = (b.sales[p] || 0) + v;
    b.profit += d.profit; b.orders += d.orders;
    out.set(key, b);
  }
  return [...out.values()];
}
function barChart(rawDays, P, width) {
  const days = bucket(rawDays);
  const W = Math.max(320, Math.round(width || 900)), H = 240, L = 46, B = 28, T = 8, R = 0;
  const platforms = Object.keys(P);
  const tot = days.map((d) => platforms.reduce((a, p) => a + (d.sales[p] || 0), 0));
  const { max, step } = niceMax(Math.max(0, ...tot));
  const svg = s('svg', { class: 'chart', width: W, height: H, viewBox: `0 0 ${W} ${H}` });
  const y = (v) => T + (H - T - B) * (1 - v / max);
  for (let v = 0; v <= max + 1e-9; v += step) { svg.append(s('line', { class: 'axis', x1: L, x2: W - R, y1: Math.round(y(v)) + 0.5, y2: Math.round(y(v)) + 0.5 }), s('text', { x: 0, y: y(v) + 4 }, gbp(v, 0))); }
  if (!days.length) return svg;
  const bw = (W - L - R) / days.length, gap = Math.max(1, Math.min(10, bw * 0.42));
  const every = Math.ceil(days.length / Math.max(3, Math.floor(W / 90)));
  days.forEach((d, i) => {
    const g = s('g', { class: 'col' });
    let acc = 0;
    for (const p of platforms) {
      const v = d.sales[p] || 0; if (!v) continue;
      g.append(s('rect', { class: 'bar', x: L + i * bw + gap / 2, y: y(acc + v), width: Math.max(1, bw - gap), height: Math.max(0, y(acc) - y(acc + v) - (acc ? 1 : 0)), rx: acc + v === tot[i] ? Math.min(2, (bw - gap) / 2) : 0, fill: P[p].color }));
      acc += v;
    }
    const hit = s('rect', { class: 'hit', x: L + i * bw, y: T, width: bw, height: H - T - B });
    hit.addEventListener('mousemove', (e) => tip(e, d, P));
    hit.addEventListener('mouseleave', () => { $('#tip').hidden = true; });
    g.append(hit); svg.append(g);
    if (i % every === 0) svg.append(s('text', { x: L + i * bw + bw / 2, y: H - 6, 'text-anchor': 'middle' }, new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-GB', d.unit === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })));
  });
  return svg;
}
function tip(e, d, P) {
  const t = $('#tip');
  const total = Object.values(d.sales).reduce((a, b) => a + b, 0);
  const when = new Date(`${d.day}T12:00:00Z`);
  t.replaceChildren(h('b', d.unit === 'month' ? when.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : d.unit === 'week' ? `Week of ${when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : when.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })),
    ...Object.entries(d.sales).map(([p, v]) => h('div', h('span', h('span.dot', { style: { background: P[p].color } }), P[p].label), h('span', gbp(v)))),
    h('div', h('span', 'Total'), h('span', gbp(total))), h('div', h('span', 'Orders'), h('span', String(d.orders))));
  t.hidden = false;
  t.style.left = `${Math.min(window.innerWidth - 200, e.clientX + 14)}px`; t.style.top = `${e.clientY + 14}px`;
}
function split(byP, T, P, conns) {
  const entries = Object.entries(P).map(([p, x]) => [p, x, (byP[p] || {}).sales || 0]);
  const tot = entries.reduce((a, e) => a + e[2], 0);
  const bar = tot ? h('div.share', ...entries.filter((e) => e[2] > 0).map(([, x, v]) => h('i', { title: x.label, style: { flex: String(v), background: x.color } }))) : h('div.share.none', h('i'));
  return h('div', bar, h('ul.plist', ...entries.map(([p, x, v]) => {
    const on = (conns[p] && conns[p].configured) || v > 0;   // stored sales still count after a disconnect
    return h(`li${on ? '' : '.off'}`, h('span', h('span.dot', { style: { background: on ? x.color : 'var(--raise2)' } }), x.label), h('span.num', on ? `${gbp(v)}${tot ? `  ·  ${Math.round((v / tot) * 100)}%` : ''}` : '—'),
      h('small', on ? `${(byP[p] || {}).orders || 0} orders · ${gbp((byP[p] || {}).fees || 0)} fees` : 'not connected'));
  })));
}

/* ------------------------------------------------------------------ ORDERS */
function buildOrders() {
  let plat = null;
  const search = h('input.search', { type: 'text', placeholder: 'Search order number, product or SKU' });
  let timer = null;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 250); });
  const chips = h('div.chips');
  const body = h('div'), count = h('small.mut');
  function drawChips() {
    const P = S.app.platforms;
    chips.replaceChildren(h(`button.chip${!plat ? '.on' : ''}`, { onclick: () => { plat = null; drawChips(); refresh(); } }, 'All'), ...Object.entries(P).map(([p, x]) => h(`button.chip${plat === p ? '.on' : ''}`, { onclick: () => { plat = p; drawChips(); refresh(); } }, h('span.dot', { style: { background: x.color } }), x.label)));
  }
  async function refresh() {
    if (!S.app) return;
    if (!chips.childElementCount) drawChips();
    const r = S.dash ? S.dash.range : { from: 0 };
    let list;
    try { list = await cv.invoke('orders:list', { platform: plat, q: search.value, from: r.from || 0 }); } catch { return; }
    const P = S.app.platforms;
    count.textContent = `${list.length} order${list.length === 1 ? '' : 's'}`;
    body.replaceChildren(list.length ? h('table', h('thead', h('tr', h('th', 'Date'), h('th', 'Platform'), h('th', 'Order'), h('th', 'Items'), h('th', 'Status'), h('th.r', 'Total'), h('th.r', 'Fees'), h('th.r', 'Item cost'), h('th.r', 'Profit*'))),
      h('tbody', ...list.map((o) => {
        const counted = o.status !== 'cancelled' && o.status !== 'pending' && o.total > 0;
        const profit = (counted ? o.total - o.cogs : 0) - o.fees;
        return h('tr', h('td', h('div', new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })), h('small', new Date(o.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))),
          h('td', h('span.badge', h('span.dot', { style: { background: P[o.platform].color } }), P[o.platform].label)),
          h('td', o.url ? h('a.lk', { onclick: () => call('open:url', { url: o.url }).catch(() => {}) }, o.number) : o.number),
          h('td', h('div.t', o.lines.map((l) => `${l.title}${l.qtyOrdered > 1 ? ` ×${l.qtyOrdered}` : ''}`).join(', ')), h('small', o.lines.map((l) => l.sku).filter(Boolean).join(', '))),
          h('td', h(`span.pill.${o.status}`, o.status.replace('_', ' '))),
          h('td.r', gbp(o.total), o.refunded ? h('div', h('small', `${gbp(o.refunded)} refunded`)) : null), h('td.r.mut', gbp(o.fees)), h('td.r.mut', o.cogs ? gbp(o.cogs) : '—'), h(`td.r.${profit >= 0 ? 'up' : 'dn'}`, gbp(profit)));
      }))) : h('div.empty', 'No orders match.'));
  }
  const el = h('div', h('div.toolbar', chips, h('span.grow'), count, search), body, h('div.dimt', { style: { marginTop: '10px', fontSize: '12px' } }, '*Profit per order is before your postage; the overview includes postage.'));
  return { el, refresh };
}

/* ------------------------------------------------------------------ PRODUCTS */
function buildProducts() {
  const body = h('div'), sugBox = h('div');
  let busy = false;
  const editing = () => body.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
  async function refresh(force = false) {
    if (busy || (!force && editing())) return;
    let t;
    try { t = await cv.invoke('products:table'); } catch { return; }
    const P = S.app.platforms;
    const groups = new Map(t.groups.map((g) => [g.id, { ...g, rows: [] }]));
    const loose = [];
    for (const r of t.rows) (r.group && groups.get(r.group) ? groups.get(r.group).rows : loose).push(r);
    // Listings that share a SKU but have no group yet: offer one-click grouping by SKU.
    const groupSel = () => h('select', h('option', { value: '' }, 'Add to product…'), ...[...groups.values()].map((g) => h('option', { value: g.id }, g.name.slice(0, 60))));
    const act = async (fn) => { busy = true; try { await fn(); } catch { /* toast shown */ } finally { busy = false; refresh(true); } };
    const costInput = (g) => {
      const i = h('input.cost', { type: 'number', min: 0, step: 0.01, placeholder: '£ each', value: g.cost == null ? '' : (g.cost / 100).toFixed(2) });
      i.addEventListener('change', () => act(() => call('products:update', { id: g.id, cost: i.value === '' ? null : Number(i.value) }).then(() => toast('Cost saved', 'ok'))));
      return i;
    };
    const skuInput = (g) => {
      const i = h('input.sku', { type: 'text', placeholder: 'SKU', value: g.sku || '' });
      i.addEventListener('change', () => act(() => call('products:update', { id: g.id, sku: i.value })));
      return i;
    };
    const units = (rows) => rows.reduce((a, r) => a + r.units, 0), rev = (rows) => rows.reduce((a, r) => a + r.revenue, 0);
    const gRows = [...groups.values()].sort((a, b) => rev(b.rows) - rev(a.rows));
    body.replaceChildren(
      h('div.card', h('h3', 'Your products', h('span.grow'), h('small', `${gRows.length} matched · cost per unit is used for profit`)),
        gRows.length ? h('table', h('thead', h('tr', h('th', 'Product'), h('th', 'SKU'), h('th', 'Listings'), h('th.r', 'Units'), h('th.r', 'Revenue'), h('th.r', 'Cost each'))),
          h('tbody', ...gRows.map((g) => h('tr', h('td', h('div.t', g.name)), h('td', skuInput(g)), h('td', ...g.rows.map((r) => h('span.badge', { title: r.title }, h('span.dot', { style: { background: P[r.platform].color } }), P[r.platform].label, h('button.x', { title: 'Remove from this product', 'aria-label': `Remove ${P[r.platform].label} listing from this product`, onclick: () => act(() => call('products:unassign', { ref: r.ref })) }, '×')))),
            h('td.r', String(units(g.rows))), h('td.r', gbp(rev(g.rows))), h('td.r', costInput(g))))))
          : h('div.empty', 'Nothing matched yet. Create products from your listings below: one product per real item, then add its cost.')),
      h('div.card', { style: { marginTop: '16px' } }, h('h3', 'Listings not matched yet', h('span.grow'), h('small', `${loose.length} listings`),
        loose.length > 1 ? h('button.btn', { title: 'Makes one product per listing (named after it, with its SKU). Merge duplicates afterwards with "Add to product".', onclick: () => act(async () => { for (const r of loose) await call('products:create', { name: r.title, sku: r.sku || '', members: [r.ref] }); toast(`${loose.length} products created: add their costs above`, 'ok'); }) }, 'One product per listing') : null),
        loose.length ? h('table', h('thead', h('tr', h('th', 'Listing'), h('th', 'Platform'), h('th', 'SKU'), h('th.r', 'Units'), h('th.r', 'Revenue'), h('th', ''))),
          h('tbody', ...loose.sort((a, b) => b.revenue - a.revenue).map((r) => {
            const sel = groupSel();
            sel.addEventListener('change', () => { if (sel.value) act(() => call('products:assign', { ref: r.ref, group: sel.value })); });
            return h('tr', h('td', h('div.t', r.title)), h('td', h('span.badge', h('span.dot', { style: { background: P[r.platform].color } }), P[r.platform].label)), h('td.nw', h('small', r.sku || '—')), h('td.r', String(r.units)), h('td.r', gbp(r.revenue)),
              h('td.r', h('div.actions.row', h('button.btn', { onclick: () => act(() => call('products:create', { name: r.title, sku: r.sku || '', members: [r.ref] }).then(() => toast('Product created: add its cost above', 'ok'))) }, 'New product'), groups.size ? sel : null)));
          }))) : h('div.empty', 'Every listing is matched.')));
    sugBox.replaceChildren(...(t.suggestions.length ? [h('div.note.info.lead', `${t.suggestions.length} listing${t.suggestions.length === 1 ? ' looks' : 's look'} like a product you already sell.`, ...t.suggestions.slice(0, 3).map((x) => h('button.btn', { onclick: () => act(async () => { if (x.group) await call('products:assign', { ref: x.ref, group: x.group }); else { const row = t.rows.find((r) => r.ref === x.with); await call('products:create', { name: row ? row.title : 'Product', sku: (row && row.sku) || '', members: [x.with, x.ref] }); } }) }, `Match ${(S.app.platforms[x.ref.split(':')[0]] || {}).label || ''} listing`)))] : []));
  }
  const el = h('div', sugBox, body, h('div.note.info', { style: { marginTop: '28px' } }, 'Same SKU on every platform = matched automatically. Pushing a SKU to your listings on each platform comes with the next updates.'));
  return { el, refresh: () => refresh(false) };
}

/* ------------------------------------------------------------------ CONNECTIONS */
function buildConnections() {
  const res = h('div.result');
  const shop = h('input', { type: 'text', placeholder: 'yourstore.myshopify.com' });
  const cid = h('input', { type: 'text', placeholder: 'Client ID', autocomplete: 'off' });
  const sec = h('input', { type: 'password', placeholder: 'Client secret', autocomplete: 'off' });
  const st = h('span.st');
  const save = h('button.btn.primary', { onclick: async () => {
    save.disabled = true; res.textContent = 'Connecting…'; res.className = 'result mut';
    try {
      await call('settings:set', { shopify: { shop: shop.value, clientId: cid.value } });
      if (sec.value) { await call('secret:set', { name: 'shopifyClientSecret', value: sec.value }); sec.value = ''; }
      const r = await call('connect:test', { platform: 'shopify' });
      res.textContent = r.ok ? `Connected: ${r.detail}. Loading your full order history…` : `Not connected: ${r.error}`;
      res.className = `result ${r.ok ? 'up' : 'dn'}`;
      await loadApp();
    } catch (e) { res.textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); res.className = 'result dn'; } finally { save.disabled = false; }
  } }, 'Save & connect');
  const disc = h('button.btn.danger', { onclick: async () => { const r = await call('platform:disconnect', { platform: 'shopify' }).catch(() => null); if (r && r.ok) { toast('Shopify disconnected', 'ok'); await loadApp(); refresh(); } } }, 'Disconnect');
  const syncP = h('button.btn', { onclick: async () => { await call('sync:now', { platform: 'shopify' }).catch(() => {}); refresh(); } }, 'Sync now');
  const link = (url, text) => h('a.lk', { onclick: () => call('open:url', { url }).catch(() => {}) }, text);
  const P = () => S.app.platforms;
  const shopCard = h('div.card.conn',
    h('header', h('div', h('b', 'Shopify'), h('small', 'celestialvault.co.uk · read-only')), st),
    h('ol.steps',
      h('li', 'Open ', link('https://dev.shopify.com/dashboard', 'Shopify Dev Dashboard'), ' (Shopify admin › Settings › Apps › Develop apps links there) and create an app called ', h('code', 'Celestial Vault Sales'), '.'),
      h('li', 'Give it the scopes ', h('code', 'read_orders'), ' ', h('code', 'read_all_orders'), ' ', h('code', 'read_products'), ', release a version, then install it on your store.'),
      h('li', 'In the app\'s ', h('b', 'Settings › Protected customer data access'), ' select Level 1 ', h('b', 'Customer data'), ' only. Without it Shopify blocks orders.'),
      h('li', 'Copy the app\'s ', h('b', 'Client ID'), ' and ', h('b', 'Client secret'), ' from its settings into the boxes below.')),
    h('div.form', h('label', 'Store address'), shop, h('label', 'Client ID'), cid, h('label', 'Client secret'), sec),
    h('div.actions', save, syncP, disc), res);
  /* eBay: keys are saved first, then eBay's own sign-in window gives the app read access to orders. */
  const eApp = h('input', { type: 'text', placeholder: 'e.g. AlexHapp-Celestia-PRD-1a2b3c4d5-6e7f8a9b', spellcheck: false });
  const eRu = h('input', { type: 'text', placeholder: 'e.g. Alex_Happy-AlexHapp-Celest-abcdef', spellcheck: false });
  const eCert = h('input', { type: 'password', placeholder: 'PRD-…', autocomplete: 'off' });
  const eSt = h('span.st'), eRes = h('div.result');
  const eErr = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const eSave = async () => {
    await call('settings:set', { ebay: { appId: eApp.value, ruName: eRu.value } });
    if (eCert.value) { await call('secret:set', { name: 'ebayCertId', value: eCert.value }); eCert.value = ''; }
    delete eApp.dataset.touched; delete eRu.dataset.touched;
    await loadApp();
  };
  const eLogin = h('button.btn.primary', { onclick: async () => {
    eLogin.disabled = true; eRes.textContent = 'Opening eBay sign-in…'; eRes.className = 'result mut';
    try {
      await eSave();
      eRes.textContent = 'Sign in and press "Agree" in the eBay window.';
      const r = await cv.invoke('ebay:login');
      eRes.textContent = `Connected: ${r.detail}. Loading up to two years of orders…`; eRes.className = 'result up';
      await loadApp();
    } catch (e) { eRes.textContent = eErr(e); eRes.className = 'result dn'; } finally { eLogin.disabled = false; refresh(); }
  } }, 'Sign in with eBay');
  const eSync = h('button.btn', { onclick: async () => { await call('sync:now', { platform: 'ebay' }).catch(() => {}); refresh(); } }, 'Sync now');
  const eDisc = h('button.btn.danger', { onclick: async () => { const r = await call('platform:disconnect', { platform: 'ebay' }).catch(() => null); if (r && r.ok) { toast('eBay disconnected', 'ok'); await loadApp(); refresh(); } } }, 'Disconnect');
  const ebayCard = h('div.card.conn',
    h('header', h('div', h('b', 'eBay'), h('small', 'ebay.co.uk · read-only')), eSt),
    h('ol.steps',
      h('li', 'On ', link('https://developer.ebay.com/my/keys', 'eBay Developers › Application Keys'), ', use the ', h('b', 'Production'), ' keyset. If eBay says it is not enabled yet, complete its "Marketplace account deletion" step first.'),
      h('li', 'Next to the Production App ID open ', h('b', 'User Tokens'), ' › ', h('b', 'Get a Token from eBay via Your Application'), ' › ', h('b', 'Add eBay Redirect URL'), '. Set "Your auth accepted URL" to ', h('code', 'https://www.celestialvault.co.uk/ebay-connected'), ' and the declined URL to ', h('code', 'https://www.celestialvault.co.uk/ebay-declined'), ', tick ', h('b', 'OAuth Enabled'), ' and save. These pages never need to exist: the app catches the redirect.'),
      h('li', 'Copy the ', h('b', 'App ID'), ', ', h('b', 'Cert ID'), ' and the new ', h('b', 'RuName'), ' (eBay Redirect URL name) below, then press ', h('b', 'Sign in with eBay'), '.')),
    h('div.form', h('label', 'App ID (Client ID)'), eApp, h('label', 'Cert ID (Client Secret)'), eCert, h('label', 'RuName'), eRu),
    h('div.actions', eLogin, eSync, eDisc), eRes);
  for (const i of [eApp, eRu]) i.addEventListener('input', () => { i.dataset.touched = '1'; });
  /* TikTok Shop: an in-house app in Partner Center; TikTok's own page authorises it for the shop. */
  const tKey = h('input', { type: 'text', placeholder: 'App Key', spellcheck: false });
  const tSvc = h('input', { type: 'text', placeholder: 'Service ID, or paste the authorisation link', spellcheck: false });
  const tSec = h('input', { type: 'password', placeholder: 'App Secret', autocomplete: 'off' });
  const tSt = h('span.st'), tRes = h('div.result');
  const tLogin = h('button.btn.primary', { onclick: async () => {
    tLogin.disabled = true; tRes.textContent = 'Opening TikTok Shop…'; tRes.className = 'result mut';
    try {
      await call('settings:set', { tiktok: { appKey: tKey.value, serviceId: tSvc.value } });
      if (tSec.value) { await call('secret:set', { name: 'tiktokAppSecret', value: tSec.value }); tSec.value = ''; }
      delete tKey.dataset.touched; delete tSvc.dataset.touched;
      await loadApp();
      tRes.textContent = 'Log in to your seller account and press "Authorise" in the TikTok window.';
      const r = await cv.invoke('tiktok:login');
      tRes.textContent = `Connected: ${r.detail}. Loading your orders; fees appear as TikTok settles each order.`; tRes.className = 'result up';
      await loadApp();
    } catch (e) { tRes.textContent = eErr(e); tRes.className = 'result dn'; } finally { tLogin.disabled = false; refresh(); }
  } }, 'Authorise on TikTok');
  const tSync = h('button.btn', { onclick: async () => { await call('sync:now', { platform: 'tiktok' }).catch(() => {}); refresh(); } }, 'Sync now');
  const tDisc = h('button.btn.danger', { onclick: async () => { const r = await call('platform:disconnect', { platform: 'tiktok' }).catch(() => null); if (r && r.ok) { toast('TikTok Shop disconnected', 'ok'); await loadApp(); refresh(); } } }, 'Disconnect');
  const tiktokCard = h('div.card.conn',
    h('header', h('div', h('b', 'TikTok Shop'), h('small', 'UK shop · read-only')), tSt),
    h('ol.steps',
      h('li', 'In ', link('https://partner.tiktokshop.com/', 'TikTok Shop Partner Center'), ' open ', h('b', 'App & Service'), ' › your ', h('b', 'Seller in-house'), ' app (create one if needed, signed in with the shop\'s admin email).'),
      h('li', 'Under ', h('b', 'API scopes'), ' add ', h('b', 'Order Information'), ' and ', h('b', 'Finance Information'), '. Set the redirect URL to ', h('code', 'https://www.celestialvault.co.uk/tiktok-connected'), '. It never needs to exist.'),
      h('li', 'Copy the ', h('b', 'App Key'), ', ', h('b', 'App Secret'), ' and ', h('b', 'Service ID'), ' (or the authorisation link) below, then press ', h('b', 'Authorise on TikTok'), '.')),
    h('div.form', h('label', 'App Key'), tKey, h('label', 'App Secret'), tSec, h('label', 'Service ID'), tSvc),
    h('div.actions', tLogin, tSync, tDisc), tRes);
  for (const i of [tKey, tSvc]) i.addEventListener('input', () => { i.dataset.touched = '1'; });
  /* Whatnot: a personal access token; fees are estimated from the seller's rates (the API has none). */
  const wTok = h('input', { type: 'password', placeholder: 'wn_pat_tk_…', autocomplete: 'off' });
  const rate = (ph) => h('input.cost', { type: 'number', min: 0, step: 0.01, placeholder: ph });
  const wCom = rate('6.67'), wPro = rate('2.42'), wFix = rate('0.25'), wVat = h('input.toggle', { type: 'checkbox' });
  const wSt = h('span.st'), wRes = h('div.result');
  const saveRates = () => call('settings:set', { whatnot: { rates: { commission: wCom.value, processing: wPro.value, fixed: wFix.value, vat: wVat.checked } } }).then(loadApp).then(() => toast('Whatnot fee rates saved: orders are re-estimated', 'ok')).catch(() => {});
  for (const i of [wCom, wPro, wFix]) i.addEventListener('change', saveRates);
  wVat.addEventListener('change', saveRates);
  const wSave = h('button.btn.primary', { onclick: async () => {
    wSave.disabled = true; wRes.textContent = 'Connecting…'; wRes.className = 'result mut';
    try {
      if (wTok.value) { await call('secret:set', { name: 'whatnotToken', value: wTok.value }); wTok.value = ''; }
      const r = await call('connect:test', { platform: 'whatnot' });
      wRes.textContent = r.ok ? `Connected: ${r.detail}. Loading every order; the first load can take a few minutes.` : `Not connected: ${r.error}`;
      wRes.className = `result ${r.ok ? 'up' : 'dn'}`;
      await loadApp();
    } catch (e) { wRes.textContent = eErr(e); wRes.className = 'result dn'; } finally { wSave.disabled = false; refresh(); }
  } }, 'Save & connect');
  const wSync = h('button.btn', { onclick: async () => { await call('sync:now', { platform: 'whatnot' }).catch(() => {}); refresh(); } }, 'Sync now');
  const wDisc = h('button.btn.danger', { onclick: async () => { const r = await call('platform:disconnect', { platform: 'whatnot' }).catch(() => null); if (r && r.ok) { toast('Whatnot disconnected', 'ok'); await loadApp(); refresh(); } } }, 'Disconnect');
  const whatnotCard = h('div.card.conn',
    h('header', h('div', h('b', 'Whatnot'), h('small', 'shows and Buy It Now · read-only')), wSt),
    h('ol.steps',
      h('li', 'Signed in as the account owner, open ', link('https://www.whatnot.com/dashboard/developer?tab=tokens', 'Whatnot › Developer › Personal access tokens'), ' and press ', h('b', 'Generate new token'), '.'),
      h('li', 'Name it ', h('code', 'Celestial Vault Sales'), ', choose an expiry (no expiry means no renewing), and tick only ', h('b', 'Orders: read'), '. Whatnot shows the token once, so copy it straight away.'),
      h('li', 'Paste it below and press ', h('b', 'Save & connect'), '.')),
    h('div.form', h('label', 'Access token'), wTok),
    h('div.setrow', h('div.grow', 'Commission', h('small', 'percentage of the sale price')), wCom, h('span.mut', '%')),
    h('div.setrow', h('div.grow', 'Payment processing', h('small', 'percentage of the order total, plus a fixed fee')), wPro, h('span.mut', '% +  £'), wFix),
    h('div.setrow', h('div.grow', 'VAT on fees', h('small', 'off if you gave Whatnot a VAT number')), wVat),
    h('div.dimt', { style: { fontSize: '12.5px', margin: '6px 0 18px' } }, 'Whatnot\'s API does not report fees, so they are estimated with these rates (UK standard). Your Whatnot statement has the exact figures.'),
    h('div.actions', wSave, wSync, wDisc), wRes);
  const el = h('div.grid.conns', shopCard, ebayCard, tiktokCard, whatnotCard);
  function refresh() {
    if (!S.app) return;
    const c = S.app.connections.shopify;
    if (document.activeElement !== shop && !shop.dataset.touched) shop.value = S.app.settings.shopify.shop || '';
    if (document.activeElement !== cid && !cid.dataset.touched) cid.value = S.app.settings.shopify.clientId || '';
    sec.placeholder = S.app.secrets.shopifyClientSecret ? 'saved (type to replace)' : 'Client secret';
    st.className = `st pill ${c.configured ? (c.error ? 'refunded' : 'paid') : ''}`;
    st.textContent = c.configured ? (c.error ? 'error' : c.running ? 'syncing…' : `${c.orders} orders · ${c.lastSync ? ago(c.lastSync) : 'connecting'}`) : 'not connected';
    if (c.error && !res.textContent) { res.textContent = c.error; res.className = 'result dn'; }
    disc.hidden = !c.configured; syncP.hidden = !c.configured;
    const e = S.app.connections.ebay, es = S.app.settings.ebay || {};
    if (document.activeElement !== eApp && !eApp.dataset.touched) eApp.value = es.appId || '';
    if (document.activeElement !== eRu && !eRu.dataset.touched) eRu.value = es.ruName || '';
    eCert.placeholder = S.app.secrets.ebayCertId ? 'saved (type to replace)' : 'PRD-…';
    eSt.className = `st pill ${e.configured ? (e.error ? 'refunded' : 'paid') : e.needsLogin ? 'pending' : ''}`;
    eSt.textContent = e.configured ? (e.error ? 'error' : e.running ? 'syncing…' : `${e.orders} orders · ${e.lastSync ? ago(e.lastSync) : 'connecting'}`) : e.needsLogin ? 'sign-in needed' : 'not connected';
    if (e.error && !eRes.textContent) { eRes.textContent = e.error; eRes.className = 'result dn'; }
    eLogin.textContent = e.configured ? 'Sign in again' : 'Sign in with eBay';
    eLogin.className = e.configured ? 'btn' : 'btn primary';
    eDisc.hidden = !e.configured && !S.app.secrets.ebayCertId; eSync.hidden = !e.configured;
    const t = S.app.connections.tiktok, ts = S.app.settings.tiktok || {};
    if (document.activeElement !== tKey && !tKey.dataset.touched) tKey.value = ts.appKey || '';
    if (document.activeElement !== tSvc && !tSvc.dataset.touched) tSvc.value = ts.serviceId || '';
    tSec.placeholder = S.app.secrets.tiktokAppSecret ? 'saved (type to replace)' : 'App Secret';
    tSt.className = `st pill ${t.configured ? (t.error ? 'refunded' : 'paid') : t.needsLogin ? 'pending' : ''}`;
    tSt.textContent = t.configured ? (t.error ? 'error' : t.running ? 'syncing…' : `${ts.shopName || 'shop'} · ${t.orders} orders · ${t.lastSync ? ago(t.lastSync) : 'connecting'}`) : t.needsLogin ? 'authorisation needed' : 'not connected';
    if (t.error && !tRes.textContent) { tRes.textContent = t.error; tRes.className = 'result dn'; }
    tLogin.textContent = t.configured ? 'Authorise again' : 'Authorise on TikTok';
    tLogin.className = t.configured ? 'btn' : 'btn primary';
    tDisc.hidden = !t.configured && !S.app.secrets.tiktokAppSecret; tSync.hidden = !t.configured;
    const w = S.app.connections.whatnot, wr = (S.app.settings.whatnot || {}).rates || {};
    wTok.placeholder = S.app.secrets.whatnotToken ? 'saved (paste a new one to replace)' : 'wn_pat_tk_…';
    for (const [i, k] of [[wCom, 'commission'], [wPro, 'processing'], [wFix, 'fixed']]) if (document.activeElement !== i) i.value = wr[k] ?? '';
    wVat.checked = wr.vat !== false;
    wSt.className = `st pill ${w.configured ? (w.error ? 'refunded' : 'paid') : ''}`;
    wSt.textContent = w.configured ? (w.error ? 'error' : w.running ? 'syncing…' : `${w.orders} orders · ${w.lastSync ? ago(w.lastSync) : 'connecting'}`) : 'not connected';
    if (w.error && !wRes.textContent) { wRes.textContent = w.error; wRes.className = 'result dn'; }
    wDisc.hidden = !w.configured; wSync.hidden = !w.configured;
  }
  for (const i of [shop, cid]) i.addEventListener('input', () => { i.dataset.touched = '1'; });
  return { el, refresh };
}

/* ------------------------------------------------------------------ SETTINGS */
function buildSettings() {
  const P = S.app.platforms;
  const post = {};
  const postRows = Object.entries(P).map(([p, x]) => { const i = h('input.cost', { type: 'number', min: 0, step: 0.01, placeholder: '0.00' }); post[p] = i; i.addEventListener('change', () => call('settings:set', { postage: { [p]: i.value } }).then(loadApp).then(() => toast(`${x.label} postage saved`, 'ok')).catch(() => {})); return h('div.setrow', h('span.dot', { style: { background: x.color } }), h('div.grow', x.label, h('small', 'what postage and packaging cost you per order')), h('span.mut', '£'), i); });
  const tog = (path) => { const t = h('input.toggle', { type: 'checkbox' }); t.addEventListener('change', () => call('settings:set', { alerts: path(t.checked) }).then(loadApp).catch(() => {})); return t; };
  const tDesk = tog((v) => ({ desktop: v })), tSound = tog((v) => ({ sound: v }));
  const tTg = tog((v) => ({ telegram: { enabled: v } })), tDc = tog((v) => ({ discord: { enabled: v } }));
  const tgTok = h('input', { type: 'password', placeholder: 'Bot token from @BotFather', autocomplete: 'off' });
  const tgChat = h('input', { type: 'text', placeholder: 'Chat id, e.g. 123456789' });
  const dcHook = h('input', { type: 'password', placeholder: 'https://discord.com/api/webhooks/…', autocomplete: 'off' });
  tgTok.addEventListener('change', () => call('secret:set', { name: 'telegramBotToken', value: tgTok.value }).then(() => { tgTok.value = ''; toast('Telegram token saved', 'ok'); return loadApp(); }).catch(() => {}));
  tgChat.addEventListener('change', () => call('settings:set', { alerts: { telegram: { chatId: tgChat.value } } }).then(loadApp).then(() => toast('Chat id saved', 'ok')).catch(() => {}));
  dcHook.addEventListener('change', () => call('secret:set', { name: 'discordWebhook', value: dcHook.value }).then(() => { dcHook.value = ''; toast('Discord webhook saved', 'ok'); return loadApp(); }).catch(() => {}));
  const test = h('button.btn', { onclick: () => { if (S.app.settings.alerts.sound) chime(); call('alerts:test').then(() => toast('Test alert sent', 'ok')).catch(() => {}); } }, 'Send a test alert');
  const dataDir = h('small.dimt');
  const el = h('div.grid', { style: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' } },
    h('div.card', h('h3', 'Postage cost per order'), ...postRows, h('div.dimt', { style: { fontSize: '12px', marginTop: '10px' } }, 'Used for profit. Postage your buyers paid is already part of sales.')),
    h('div.card', h('h3', 'New-sale alerts'),
      h('div.setrow', h('div.grow', 'Desktop notification', h('small', 'Windows notification for every new sale')), tDesk),
      h('div.setrow', h('div.grow', 'Sound', h('small', 'a soft chime')), tSound),
      h('div.setrow', h('div.grow', 'Telegram', h('small', 'Message @BotFather › /newbot for a token; message your bot once, then get your chat id from @userinfobot')), tTg),
      h('div.form', { style: { marginTop: '6px' } }, h('label', 'Bot token'), tgTok, h('label', 'Chat id'), tgChat),
      h('div.setrow', h('div.grow', 'Discord', h('small', 'Channel settings › Integrations › Webhooks › New webhook › Copy URL')), tDc),
      h('div.form', { style: { marginTop: '6px' } }, h('label', 'Webhook URL'), dcHook),
      h('div.actions', test), h('div.dimt', { style: { marginTop: '14px', fontSize: '12px' } }, 'Alerts need the app running: closing the window keeps it in the system tray. Quit from the tray icon.'), dataDir));
  function refresh() {
    const st = S.app.settings;
    for (const [p, i] of Object.entries(post)) if (document.activeElement !== i) i.value = st.postage[p] || '';
    tDesk.checked = !!st.alerts.desktop; tSound.checked = !!st.alerts.sound; tTg.checked = !!st.alerts.telegram.enabled; tDc.checked = !!st.alerts.discord.enabled;
    if (document.activeElement !== tgChat) tgChat.value = st.alerts.telegram.chatId || '';
    tgTok.placeholder = S.app.secrets.telegramBotToken ? 'saved (type to replace)' : 'Bot token from @BotFather';
    dcHook.placeholder = S.app.secrets.discordWebhook ? 'saved (type to replace)' : 'https://discord.com/api/webhooks/…';
    dataDir.textContent = `Data is stored on this PC in ${S.app.dataDir}`;
  }
  return { el, refresh };
}

const BUILD = { overview: buildOverview, orders: buildOrders, products: buildProducts, connections: buildConnections, settings: buildSettings };

/* ------------------------------------------------------------------ boot */
async function loadApp() { S.app = await cv.invoke('app:state'); await refreshData(); }
cv.on(({ type, data }) => {
  if (type === 'sale') {
    S.newKeys.add(data.key);
    toast(`${data.title}\n${data.body}`, 'sale');
    if (S.app && S.app.settings.alerts.sound) chime();
    refreshData();
  } else if (type === 'data') refreshData();
  else if (type === 'sync' && S.app) { S.app.connections = data; sideStatus(); if (S.view === 'connections' && built.connections) built.connections.refresh(); }
});
(async () => {
  await loadApp();
  markRange(); nav(); go('overview');
  setInterval(() => { if (S.view === 'overview' && built.overview) built.overview.refresh(); sideStatus(); }, 30000);
})();
