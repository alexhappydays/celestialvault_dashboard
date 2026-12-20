'use strict';
// Celestial Vault Sales: Electron main process.
//
// Security model (same rules as AXIOM):
// - The window is sandboxed, context-isolated, with no Node access; it can only call the IPC channels
//   listed in CHANNELS, and every argument is validated here before it reaches the engine.
// - Platform keys and tokens are encrypted with the OS key store (safeStorage) and decrypted only in this
//   process. They are never sent to the window, logged or written in plain text.
// - Navigation away from the app is blocked; links open in the system browser only for known platform hosts.
// - Everything is read-only on the platforms in this version.
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, nativeImage, safeStorage, shell, dialog } = require('electron');
const { Store } = require('./engine/store');
const { makeHttp } = require('./engine/http');
const { SalesEngine } = require('./engine/sync');
const { Shopify, shopDomain } = require('./engine/connectors/shopify');
const { Ebay, APP_ID_RE, CERT_ID_RE, RUNAME_RE } = require('./engine/connectors/ebay');
const { Whatnot, TOKEN_RE: WN_TOKEN_RE } = require('./engine/connectors/whatnot');
const { importTiktokCsv, estimateFees: ttEstimate } = require('./engine/connectors/tiktok-csv');
const { Tiktok, serviceIdFrom, APP_KEY_RE: TT_KEY_RE, SECRET_RE: TT_SECRET_RE } = require('./engine/connectors/tiktok');
const { PLATFORMS } = require('./engine/model');
const { ordersCsv } = require('./engine/export');
const { DISCORD_RE, TG_TOKEN_RE } = require('./engine/alerts');

const TEST = !!process.env.CV_TEST;
const DATA = process.env.CV_DATA || path.join(app.getPath('userData'), 'data');
const SECRET_NAMES = ['shopifyClientSecret', 'ebayCertId', 'ebayRefreshToken', 'tiktokAppSecret', 'tiktokRefreshToken', 'whatnotToken', 'telegramBotToken', 'discordWebhook'];
// Keys the window may set. Sign-in tokens are only ever written by this process.
const USER_SECRETS = ['shopifyClientSecret', 'ebayCertId', 'tiktokAppSecret', 'whatnotToken', 'telegramBotToken', 'discordWebhook'];
const OPEN_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(shopify\.com|shopify\.dev|myshopify\.com|ebay\.co\.uk|ebay\.com|tiktokshop\.com|tiktok\.com|whatnot\.com|telegram\.org|t\.me|discord\.com|celestialvault\.co\.uk)(\/|$)/;

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null, tray = null, quitting = false;
const store = new Store(DATA);
const log = (lvl, msg) => { const line = `${new Date().toISOString()} ${lvl.toUpperCase()} ${msg}\n`; try { fs.appendFileSync(path.join(DATA, 'app.log'), line); } catch { /* ignore */ } if (!TEST) process.stdout.write(line); };

/* ------------------------------------------------------------------ settings + secrets */
const DEFAULT_SETTINGS = {
  shopify: { shop: '', clientId: '' },
  ebay: { appId: '', ruName: '', signedInAt: 0, refreshExpiresAt: 0 },
  tiktok: { appKey: '', serviceId: '', shopCipher: '', shopName: '', signedInAt: 0, refreshExpiresAt: 0, csvRates: { commission: '9', fixed: '0.5' } },
  whatnot: { rates: { commission: '6.67', processing: '2.42', fixed: '0.25', vat: true } },
  postage: { shopify: '', ebay: '', tiktok: '', whatnot: '' },
  alerts: { desktop: true, sound: true, refunds: true, telegram: { enabled: false, chatId: '' }, discord: { enabled: false } },
};
let settings = merge(DEFAULT_SETTINGS, store.load('settings', {}));
function merge(a, b) { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return o; }

let secretsCache = {};
function loadSecrets() {
  const raw = store.load('secrets', {});
  secretsCache = {};
  for (const n of SECRET_NAMES) {
    if (!raw[n]) continue;
    try { secretsCache[n] = safeStorage.decryptString(Buffer.from(raw[n], 'base64')); }
    catch (e) { log('warn', `stored ${n} cannot be decrypted on this Windows account; save it again (${e.message})`); }
  }
}
function setSecret(name, value) {
  const raw = store.load('secrets', {});
  if (!value) { delete raw[name]; delete secretsCache[name]; }
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('secure storage is not available on this PC; the key was not saved');
    raw[name] = safeStorage.encryptString(value).toString('base64');
    secretsCache[name] = value;
  }
  store.save('secrets', raw);
}
const secret = (n) => secretsCache[n] || '';

/* ------------------------------------------------------------------ engine */
const http = makeHttp();
const connectors = {
  shopify: new Shopify({ cfg: () => settings.shopify, secret: () => secret('shopifyClientSecret'), http }),
  ebay: new Ebay({ cfg: () => settings.ebay, secret: (n) => secret(n), setSecret: (n, v) => setSecret(n, v), http, onLoginNeeded: () => emit('sync', engine.connectionStatus()) }),
  tiktok: new Tiktok({ cfg: () => settings.tiktok, secret: (n) => secret(n), setSecret: (n, v) => setSecret(n, v), saveCfg: (patch) => { Object.assign(settings.tiktok, patch); store.save('settings', settings); },
    cache: { load: () => store.load('tiktok-finance', {}), save: (c) => store.save('tiktok-finance', c) }, http, onLoginNeeded: () => emit('sync', engine.connectionStatus()) }),
  whatnot: new Whatnot({ cfg: () => settings.whatnot, secret: (n) => secret(n), cache: { load: () => store.load('whatnot-items', {}), save: (c) => store.save('whatnot-items', c) }, http }),
};
const emit = (type, data) => { if (win && !win.isDestroyed()) win.webContents.send('evt', { type, data }); };
let engine = null;

function notify(order, t) {
  if (!settings.alerts.desktop || !Notification.isSupported()) return;
  const n = new Notification({ title: t.title, body: t.body, silent: true, icon: path.join(__dirname, 'assets', 'icon.png') });
  n.on('click', () => showWindow());
  n.show();
}

/* ------------------------------------------------------------------ IPC: validators */
const fail = (m) => { throw new Error(m); };
const obj = (a, ch) => (a && typeof a === 'object' && !Array.isArray(a) ? a : fail(`${ch}: expected an object`));
const str = (v, name, { max = 200, re = null, allowEmpty = true } = {}) => {
  if (v == null) v = '';
  if (typeof v !== 'string') fail(`${name} must be text`);
  const s = v.trim();
  if (s.length > max) fail(`${name} is too long`);
  if (!allowEmpty && !s) fail(`${name} is required`);
  if (s && re && !re.test(s)) fail(`${name} is not valid`);
  return s;
};
const money = (v, name) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 100000) fail(`${name} must be an amount between 0 and 100,000`); return Math.round(n * 100); };
const platform = (v) => (Object.prototype.hasOwnProperty.call(PLATFORMS, v) ? v : fail('unknown platform'));
const RANGES = ['today', 'yesterday', '7d', '30d', 'mtd', 'ytd', 'all'];
const ts = (v, name) => (v == null ? null : Number.isFinite(v) && v >= 0 && v < 4102444800000 ? v : fail(`${name} must be a time`));
const REF_RE = /^(shopify|ebay|tiktok|whatnot):[\w .-]{1,80}$/;

const CHANNELS = {
  'app:state': () => ({ settings, secrets: Object.fromEntries(SECRET_NAMES.map((n) => [n, !!secretsCache[n]])), connections: engine.connectionStatus(), platforms: PLATFORMS, version: app.getVersion(), dataDir: DATA }),
  'dash:get': (a) => { a = obj(a || {}, 'dash:get'); const r = a.rangeName ? (RANGES.includes(a.rangeName) ? a.rangeName : fail('unknown range')) : '30d'; return engine.dashboard({ rangeName: r, from: ts(a.from, 'from'), to: ts(a.to, 'to') }); },
  'orders:list': (a) => { a = obj(a || {}, 'orders:list'); return engine.orders({ platform: a.platform ? platform(a.platform) : null, q: str(a.q, 'search', { max: 80 }), from: ts(a.from, 'from') || 0, to: ts(a.to, 'to') ?? Infinity }); },
  'products:table': () => engine.productTable(),
  'products:create': (a) => { a = obj(a, 'products:create'); const members = Array.isArray(a.members) ? a.members.slice(0, 50).map((m) => str(m, 'listing', { re: REF_RE, allowEmpty: false })) : []; const g = engine.products.create({ name: str(a.name, 'name', { allowEmpty: false }), sku: str(a.sku, 'SKU', { max: 64, re: /^[\w.\-/ ]+$/ }) || null, cost: money(a.cost, 'cost'), members }); engine.saveProducts(); return g; },
  'products:assign': (a) => { a = obj(a, 'products:assign'); engine.products.assign(str(a.ref, 'listing', { re: REF_RE, allowEmpty: false }), str(a.group, 'product', { re: /^g\d{1,8}$/, allowEmpty: false })); engine.saveProducts(); return { ok: true }; },
  'products:unassign': (a) => { a = obj(a, 'products:unassign'); engine.products.unassign(str(a.ref, 'listing', { re: REF_RE, allowEmpty: false })); engine.saveProducts(); return { ok: true }; },
  'products:update': (a) => {
    a = obj(a, 'products:update');
    const patch = {};
    if ('name' in a) patch.name = str(a.name, 'name', { allowEmpty: false });
    if ('sku' in a) patch.sku = str(a.sku, 'SKU', { max: 64, re: /^[\w.\-/ ]+$/ }) || null;
    if ('cost' in a) patch.cost = money(a.cost, 'cost');
    const g = engine.products.update(str(a.id, 'product', { re: /^g\d{1,8}$/, allowEmpty: false }), patch);
    engine.saveProducts();
    return g;
  },
  'settings:set': (a) => {
    a = obj(a, 'settings:set');
    const next = JSON.parse(JSON.stringify(settings));
    if ('theme' in a) { if (a.theme !== 'dark' && a.theme !== 'light') fail('theme must be dark or light'); next.theme = a.theme; }
    if (a.shopify) { const s = obj(a.shopify, 'shopify'); if ('shop' in s) next.shopify.shop = s.shop ? shopDomain(str(s.shop, 'store address')) : ''; if ('clientId' in s) next.shopify.clientId = str(s.clientId, 'Client ID', { max: 100, re: /^[\w-]+$/ }); }
    if (a.ebay) {
      const e = obj(a.ebay, 'ebay');
      if ('appId' in e) { const v = str(e.appId, 'App ID', { max: 130 }); if (v && /-SBX-/.test(v)) fail('that is a Sandbox App ID: use the Production keyset'); if (v && !APP_ID_RE.test(v)) fail('that does not look like an eBay Production App ID (Name-App-PRD-…)'); if (v !== next.ebay.appId) { next.ebay.appId = v; ebaySignedOut(); } }
      if ('ruName' in e) { const v = str(e.ruName, 'RuName', { max: 130, re: RUNAME_RE }); if (v !== next.ebay.ruName) { next.ebay.ruName = v; ebaySignedOut(); } }
    }
    let whatnotRatesChanged = false;
    if (a.whatnot) {
      const w = obj(obj(a.whatnot, 'whatnot').rates || {}, 'Whatnot fees');
      const pct = (v, name) => { const n = Number(v); if (v === '' || !Number.isFinite(n) || n < 0 || n > 30) fail(`${name} must be a percentage between 0 and 30`); return String(n); };
      const r = { ...next.whatnot.rates };
      if ('commission' in w) r.commission = pct(w.commission, 'Commission');
      if ('processing' in w) r.processing = pct(w.processing, 'Processing fee');
      if ('fixed' in w) { const n = Number(w.fixed); if (w.fixed === '' || !Number.isFinite(n) || n < 0 || n > 5) fail('The fixed fee must be between £0 and £5'); r.fixed = String(n); }
      if ('vat' in w) { if (typeof w.vat !== 'boolean') fail('VAT must be on or off'); r.vat = w.vat; }
      whatnotRatesChanged = JSON.stringify(r) !== JSON.stringify(next.whatnot.rates);
      next.whatnot.rates = r;
    }
    let tiktokRatesChanged = false;
    if (a.tiktok && a.tiktok.csvRates) {
      const w = obj(a.tiktok.csvRates, 'TikTok fees');
      const r = { ...next.tiktok.csvRates };
      if ('commission' in w) { const n = Number(w.commission); if (w.commission === '' || !Number.isFinite(n) || n < 0 || n > 30) fail('Commission must be a percentage between 0 and 30'); r.commission = String(n); }
      if ('fixed' in w) { const n = Number(w.fixed); if (w.fixed === '' || !Number.isFinite(n) || n < 0 || n > 5) fail('The fee per order must be between £0 and £5'); r.fixed = String(n); }
      tiktokRatesChanged = JSON.stringify(r) !== JSON.stringify(next.tiktok.csvRates);
      next.tiktok.csvRates = r;
    }
    if (a.tiktok) {
      const t = obj(a.tiktok, 'tiktok');
      if ('appKey' in t) { const v = str(t.appKey, 'App Key', { max: 40, re: TT_KEY_RE }); if (v !== next.tiktok.appKey) { next.tiktok.appKey = v; tiktokSignedOut(next.tiktok); } }
      if ('serviceId' in t) { const raw = str(t.serviceId, 'Service ID', { max: 300 }); const v = raw ? serviceIdFrom(raw) || fail('enter the Service ID, or paste the authorisation link from Partner Center') : ''; if (v !== next.tiktok.serviceId) { next.tiktok.serviceId = v; tiktokSignedOut(next.tiktok); } }
    }
    if (a.postage) { for (const [p, v] of Object.entries(obj(a.postage, 'postage'))) { platform(p); const m = money(v, `${p} postage`); next.postage[p] = m == null ? '' : (m / 100).toFixed(2); } }
    if (a.alerts) {
      const x = obj(a.alerts, 'alerts');
      for (const k of ['desktop', 'sound', 'refunds']) if (k in x) { if (typeof x[k] !== 'boolean') fail(`${k} must be on or off`); next.alerts[k] = x[k]; }
      if (x.telegram) { const t = obj(x.telegram, 'telegram'); if ('enabled' in t) next.alerts.telegram.enabled = !!t.enabled; if ('chatId' in t) next.alerts.telegram.chatId = str(t.chatId, 'chat id', { max: 24, re: /^-?\d{3,20}$/ }); }
      if (x.discord) { const d = obj(x.discord, 'discord'); if ('enabled' in d) next.alerts.discord.enabled = !!d.enabled; }
    }
    settings = next; store.save('settings', settings);
    if (tiktokRatesChanged) {                                    // re-estimate imported TikTok orders
      const s = engine.state.tiktok;
      for (const o of Object.values(s.orders)) if (o.source === 'csv') o.fees = o.status === 'cancelled' || o.status === 'pending' ? 0 : ttEstimate(o.total, settings.tiktok.csvRates);
      engine.importOrders('tiktok', []);
    }
    if (whatnotRatesChanged && connectors.whatnot.configured()) { engine.reset('whatnot'); engine.sync('whatnot').catch(() => {}); }   // re-estimate every order
    return { ok: true, settings };
  },
  'secret:set': (a) => {
    a = obj(a, 'secret:set');
    const name = USER_SECRETS.includes(a.name) ? a.name : fail('unknown key');
    const value = str(a.value, name, { max: 400 });
    if (value && name === 'discordWebhook' && !DISCORD_RE.test(value)) fail('that is not a Discord webhook URL (https://discord.com/api/webhooks/…)');
    if (value && name === 'telegramBotToken' && !TG_TOKEN_RE.test(value)) fail('that is not a Telegram bot token (from @BotFather, like 123456:ABC…)');
    if (value && name === 'shopifyClientSecret' && !/^[\w-]{16,120}$/.test(value)) fail('that does not look like a Shopify Client Secret');
    if (value && name === 'whatnotToken' && !WN_TOKEN_RE.test(value)) fail('that is not a Whatnot personal access token (it starts with wn_pat_tk_)');
    if (value && name === 'tiktokAppSecret' && !TT_SECRET_RE.test(value)) fail('that does not look like a TikTok Shop App Secret');
    if (value && name === 'ebayCertId' && !CERT_ID_RE.test(value)) fail(/^SBX-/.test(value) ? 'that is a Sandbox Cert ID: use the Production keyset' : 'that does not look like an eBay Production Cert ID (PRD-…)');
    const prevCert = secret('ebayCertId'), prevTt = secret('tiktokAppSecret');
    setSecret(name, value);
    if (name === 'shopifyClientSecret') connectors.shopify.token = null;
    if (name === 'ebayCertId' && value !== prevCert) ebaySignedOut();
    if (name === 'tiktokAppSecret' && value !== prevTt) tiktokSignedOut(settings.tiktok);
    return { ok: true };
  },
  'connect:test': async (a) => {
    a = obj(a, 'connect:test');
    const c = connectors[platform(a.platform)];
    if (c.soon) return { ok: false, error: 'coming in the next update' };
    if (c.needsLogin && c.needsLogin()) return { ok: false, error: 'sign in first' };
    if (!c.configured()) return { ok: false, error: 'fill in every field first' };
    try { const r = await c.test(); engine.sync(a.platform).catch(() => {}); return r; } catch (e) { return { ok: false, error: e.message }; }
  },
  'sync:now': async (a) => { a = obj(a || {}, 'sync:now'); if (a.platform) await engine.sync(platform(a.platform)); else await engine.syncAll(); return { ok: true, connections: engine.connectionStatus() }; },
  'alerts:test': async () => {
    const fake = { key: 'test:1', platform: 'shopify', number: 'TEST', total: 4999, lines: [{ title: 'Test alert from Celestial Vault Sales', qty: 1 }], status: 'paid', createdAt: Date.now() };
    await engine.announce(fake, { test: true });
    return { ok: true };
  },
  'platform:disconnect': async (a) => {
    a = obj(a, 'platform:disconnect');
    const p = platform(a.platform);
    if (!TEST) {
      const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Disconnect', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Disconnect', message: `Disconnect ${PLATFORMS[p].label}?`, detail: 'Its saved keys are deleted from this PC and its downloaded orders are removed from the dashboard. Nothing changes on the platform itself. You can connect again at any time.' });
      if (r.response !== 0) return { ok: false, reason: 'cancelled' };
    }
    if (p === 'shopify') { setSecret('shopifyClientSecret', ''); settings.shopify = { shop: '', clientId: '' }; store.save('settings', settings); connectors.shopify.token = null; }
    if (p === 'ebay') { setSecret('ebayCertId', ''); ebaySignedOut(); settings.ebay = { ...DEFAULT_SETTINGS.ebay }; store.save('settings', settings); }
    if (p === 'whatnot') { setSecret('whatnotToken', ''); store.save('whatnot-items', {}); }
    if (p === 'tiktok') { setSecret('tiktokAppSecret', ''); tiktokSignedOut(settings.tiktok); settings.tiktok = { ...DEFAULT_SETTINGS.tiktok }; store.save('settings', settings); store.save('tiktok-finance', {}); }
    engine.reset(p);
    return { ok: true };
  },
  'ebay:login': async () => {
    const c = connectors.ebay;
    if (!c.keysSet()) fail('save the App ID, Cert ID and RuName first');
    if (loginOpen) fail('a sign-in window is already open');
    const code = await signInWindow({ title: 'Sign in with eBay', ownHost: EBAY_HOST, url: (state) => c.authorizeUrl(state), requireState: true });
    const r = await c.exchange(code);
    settings.ebay.signedInAt = Date.now(); settings.ebay.refreshExpiresAt = r.refreshExpiresAt; store.save('settings', settings);
    const t = await c.test();
    engine.sync('ebay').catch(() => {});
    return t;
  },
  'tiktok:import': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import TikTok Shop orders', buttonLabel: 'Import', properties: ['openFile'], filters: [{ name: 'TikTok order export (CSV)', extensions: ['csv'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true };
    const file = r.filePaths[0];
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 30 * 1024 * 1024) fail('that file is too large to be an order export');
    const parsed = importTiktokCsv(fs.readFileSync(file, 'utf8'), { rates: settings.tiktok.csvRates });
    const res = engine.importOrders('tiktok', parsed.orders);
    return { ok: true, read: parsed.orders.length, ...res, file: path.basename(file) };
  },
  'tiktok:login': async () => {
    const c = connectors.tiktok;
    if (!c.keysSet()) fail('save the App Key, App Secret and Service ID first');
    if (loginOpen) fail('a sign-in window is already open');
    const code = await signInWindow({ title: 'Authorise on TikTok Shop', ownHost: TIKTOK_HOST, url: (state) => c.authorizeUrl(state), requireState: false });
    await c.exchange(code);
    const t = await c.test();
    engine.sync('tiktok').catch(() => {});
    return t;
  },
  'orders:export': async (a) => {
    a = obj(a || {}, 'orders:export');
    const list = engine.orders({ platform: a.platform ? platform(a.platform) : null, from: ts(a.from, 'from') || 0, to: ts(a.to, 'to') ?? Infinity, limit: 100000 });
    if (!list.length) fail('there are no orders in this range to export');
    const day = new Date().toISOString().slice(0, 10);
    const r = await dialog.showSaveDialog(win, { title: 'Export orders', defaultPath: path.join(app.getPath('downloads'), `celestial-vault-orders-${day}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(r.filePath, ordersCsv(list), 'utf8');
    return { ok: true, rows: list.length, file: path.basename(r.filePath) };
  },
  'open:url': (a) => { a = obj(a, 'open:url'); const u = str(a.url, 'link', { max: 500 }); if (!OPEN_HOSTS.test(u)) fail('that link is not on the allowed list'); shell.openExternal(u); return { ok: true }; },
};

/* ------------------------------------------------------------------ platform sign-in windows */
function ebaySignedOut() { if (secret('ebayRefreshToken')) setSecret('ebayRefreshToken', ''); connectors.ebay.token = null; }
function tiktokSignedOut(cfg) { if (secret('tiktokRefreshToken')) setSecret('tiktokRefreshToken', ''); connectors.tiktok.token = null; if (cfg) { cfg.shopCipher = ''; cfg.shopName = ''; } }
const EBAY_HOST = /(^|\.)ebay\.(com|co\.uk)$/;
const TIKTOK_HOST = /(^|\.)(tiktokshop\.com|tiktok\.com|tiktok-shops\.com|tiktokglobalshop\.com|tiktokv\.com|tiktokcdn\.com|ttwstatic\.com|byteoversea\.com|ibytedtos\.com)$/;
let loginOpen = false;
/** Opens a platform's own sign-in page and resolves with the one-time code from its redirect to the app's
 *  redirect URL. The redirect is caught before it loads, so that URL never has to exist. The window has no
 *  preload, a throwaway session, and no pop-ups. A `state` that comes back must match the one sent. */
function signInWindow({ title, ownHost, url, requireState }) {
  const state = crypto.randomBytes(16).toString('hex');
  loginOpen = true;
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({ parent: win, modal: true, width: 520, height: 780, title, autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: `signin-${state}` } });
    let done = false;
    const finish = (err, code) => { if (done) return; done = true; loginOpen = false; if (!w.isDestroyed()) w.destroy(); if (err) reject(err); else resolve(code); };
    const check = (e, target) => {
      let u; try { u = new URL(target); } catch { return; }
      const q = u.searchParams;
      if (ownHost.test(u.hostname) && !q.has('isAuthSuccessful')) return;            // the platform's own pages
      if (!q.has('code') && !q.has('isAuthSuccessful') && !q.has('error')) return;    // e.g. a Google or Apple sign-in step
      e.preventDefault();
      const back = q.get('state');
      if (q.get('code') && (requireState ? back !== state : back != null && back !== state)) return finish(new Error('the sign-in came back with a mismatched state, so it was ignored. Try again.'));
      if (q.get('code')) return finish(null, q.get('code'));
      finish(new Error('the sign-in was declined'));
    };
    w.webContents.on('will-redirect', check);
    w.webContents.on('will-navigate', check);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.on('closed', () => finish(new Error('the sign-in window was closed before you finished')));
    w.loadURL(url(state)).catch(() => { /* a caught redirect aborts the load */ });
  });
}

/* ------------------------------------------------------------------ windows */
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1100, minHeight: 720, show: false, backgroundColor: '#0b0d14', title: 'Celestial Vault Sales',
    icon: path.join(__dirname, 'assets', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(({ url }) => { if (OPEN_HOSTS.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.once('ready-to-show', () => { if (!process.env.CV_HIDDEN) win.show(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
function showWindow() { if (!win) createWindow(); win.show(); win.focus(); }
function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(img);
  tray.setToolTip('Celestial Vault Sales');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open dashboard', click: showWindow },
    { label: 'Sync now', click: () => engine.syncAll().catch(() => {}) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

app.on('second-instance', showWindow);
app.on('window-all-closed', () => { /* stays in the tray */ });
app.on('before-quit', () => { quitting = true; if (engine) engine.stop(); });
app.whenReady().then(() => {
  loadSecrets();
  engine = new SalesEngine({ connectors, store, settings: () => settings, secret, http, notify, emit, log });
  for (const [ch, fn] of Object.entries(CHANNELS)) {
    ipcMain.handle(ch, async (e, arg) => {
      if (!win || e.sender !== win.webContents) throw new Error('not allowed');
      try { return await fn(arg); } catch (err) { log('warn', `${ch}: ${err.message}`); throw new Error(err.message); }
    });
  }
  createWindow();
  createTray();
  engine.start();
  if (process.env.CV_SHOT) setTimeout(async () => { const img = await win.webContents.capturePage(); fs.writeFileSync(process.env.CV_SHOT, img.toPNG()); quitting = true; app.quit(); }, Number(process.env.CV_SHOT_DELAY || 4000));
});

module.exports = { CHANNELS, SECRET_NAMES, OPEN_HOSTS };
