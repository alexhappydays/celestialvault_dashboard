// Window helpers and the security wiring (CSP, channel allowlist, links, no HTML injection).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gbp, delta, ago, niceMax } from '../renderer/format.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('formatting never invents values', () => {
  assert.equal(gbp(112950), '£1,129.50'); assert.equal(gbp(-4939), '−£49.39'); assert.equal(gbp(null), '—'); assert.equal(gbp(NaN), '—');
  assert.equal(delta(120, 100), 20); assert.equal(delta(5, 0), null); assert.equal(delta(5, null), null);
  assert.equal(ago(1000, 30e3), 'just now'); assert.equal(ago(0, 7200e3), '2 h ago');
  assert.deepEqual(niceMax(357), { max: 400, step: 100 }); assert.deepEqual(niceMax(0), { max: 100, step: 25 });
});

test('every channel the window may call exists in main.js, and nothing else is exposed', () => {
  const pre = read('preload.js'), main = read('main.js');
  const allowed = [...pre.matchAll(/'([a-z]+:[a-z]+)'/g)].map((m) => m[1]);
  assert.ok(allowed.length >= 15);
  for (const ch of allowed) assert.ok(main.includes(`'${ch}': `), `main.js handles ${ch}`);
  const handled = [...main.slice(main.indexOf('const CHANNELS'), main.indexOf('/* ------------------------------------------------------------------ windows')).matchAll(/\n  '([a-z]+:[a-z]+)': /g)].map((m) => m[1]);
  assert.deepEqual(handled.sort(), [...allowed].sort());
  assert.match(main, /sandbox: true/); assert.match(main, /contextIsolation: true/); assert.match(main, /nodeIntegration: false/);
  assert.match(main, /e\.sender !== win\.webContents/);
});

test('CSP is strict and the window never injects HTML', () => {
  const html = read('renderer/index.html');
  assert.match(html, /default-src 'self'; script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  const app = read('renderer/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(app, /style: `|setAttribute\('style'/);
});

test('secrets: encrypted with safeStorage, never returned to the window', () => {
  const main = read('main.js');
  assert.match(main, /safeStorage\.encryptString/);
  const state = main.slice(main.indexOf("'app:state'"), main.indexOf("'dash:get'"));
  assert.match(state, /secrets: Object\.fromEntries\(SECRET_NAMES\.map\(\(n\) => \[n, !!secretsCache\[n\]\]\)\)/, 'only whether each key is set');
});
