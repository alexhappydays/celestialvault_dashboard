// Window helpers and the security wiring (CSP, channel allowlist, no HTML injection in the React window).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gbp, delta, ago, niceMax } from '../ui/src/lib/format.ts';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

test('formatting never invents values', () => {
  assert.equal(gbp(112950), '£1,129.50'); assert.equal(gbp(-4939), '−£49.39'); assert.equal(gbp(null), '—'); assert.equal(gbp(NaN), '—');
  assert.equal(delta(120, 100), 20); assert.equal(delta(5, 0), null); assert.equal(delta(5, null), null);
  assert.equal(ago(1000, 30e3), 'just now'); assert.equal(ago(0, 7200e3), '2 h ago');
  assert.deepEqual(niceMax(357), { max: 400, step: 100 }); assert.deepEqual(niceMax(0), { max: 100, step: 25 });
});

test('every channel the window may call exists in main.js, and nothing else is exposed', () => {
  const pre = read('preload.js'), main = read('main.js');
  const allowed = [...pre.matchAll(/'([a-z]+:[a-z]+)'/g)].map((m) => m[1]);
  assert.ok(allowed.length >= 18);
  const handled = [...main.slice(main.indexOf('const CHANNELS'), main.indexOf('/* ------------------------------------------------------------------ platform sign-in windows')).matchAll(/\n  '([a-z]+:[a-z]+)': /g)].map((m) => m[1]);
  assert.deepEqual([...new Set(handled)].sort(), [...allowed].sort());
  assert.match(main, /sandbox: true/); assert.match(main, /contextIsolation: true/); assert.match(main, /nodeIntegration: false/);
  assert.match(main, /e\.sender !== win\.webContents/);
  // Every channel the React window calls is on the allowlist.
  const used = new Set(walk('ui/src').filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...read(f).matchAll(/(?:call|invoke)(?:<[^>]*>)?\('([a-z]+:[a-z]+)'/g)].map((m) => m[1])));
  for (const ch of used) assert.ok(allowed.includes(ch), `window calls ${ch}`);
  assert.ok(used.size >= 15);
});

test('CSP is strict and the window never injects HTML or runs strings as code', () => {
  const html = read('ui/index.html');
  assert.match(html, /default-src 'self'; script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  for (const f of walk('ui/src').filter((x) => /\.(tsx?|css)$/.test(x))) {
    const s = read(f);
    assert.doesNotMatch(s, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|new Function|\beval\(/, f);
    assert.doesNotMatch(s, /<style[\s>]/, `${f}: inline <style> would be blocked by the CSP`);
  }
});

test('secrets: encrypted with safeStorage, never returned to the window', () => {
  const main = read('main.js');
  assert.match(main, /safeStorage\.encryptString/);
  const state = main.slice(main.indexOf("'app:state'"), main.indexOf("'dash:get'"));
  assert.match(state, /secrets: Object\.fromEntries\(SECRET_NAMES\.map\(\(n\) => \[n, !!secretsCache\[n\]\]\)\)/, 'only whether each key is set');
});

test('the TikTok import reads the file in the main process: the window never sends a path', () => {
  const main = read('main.js');
  const imp = main.slice(main.indexOf("'tiktok:import'"), main.indexOf("'tiktok:login'"));
  assert.match(imp, /dialog\.showOpenDialog\(win/);
  assert.doesNotMatch(imp, /\ba\.(path|file)/);
});
