// Formatting helpers shared by the window (pure; tested in test/format.test.mjs).
export const gbp = (p, d = 2) => (p == null || !Number.isFinite(p) ? '—' : `${p < 0 ? '−' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const gbp0 = (p) => (Math.abs(p) >= 100000 ? gbp(p, 0) : gbp(p));
export function delta(cur, prev) { if (prev == null || !prev) return null; return ((cur - prev) / Math.abs(prev)) * 100; }
export function ago(t, now = Date.now()) {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
/** Nice axis maximum and step for a value. */
export function niceMax(v) { if (!(v > 0)) return { max: 100, step: 25 }; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) { if (m * p * 4 >= v) return { max: m * p * 4, step: m * p }; } return { max: v, step: v / 4 }; }

