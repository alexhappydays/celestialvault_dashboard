// Pure helpers: money is integer pence; nothing here invents a value.
const gbpFmt = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const gbp0Fmt = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
const ok = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p);
export const gbp = (p: number | null | undefined): string => (ok(p) ? (p < 0 ? `−${gbpFmt.format(-p / 100)}` : gbpFmt.format(p / 100)) : '—');
export const gbp0 = (p: number | null | undefined): string => (ok(p) ? (p < 0 ? `−${gbp0Fmt.format(-p / 100)}` : gbp0Fmt.format(p / 100)) : '—');
export const gbpK = (p: number): string => (Math.abs(p) >= 100000 ? `£${(p / 100000).toFixed(p >= 1000000 ? 0 : 1)}k` : gbp0(p));
export const num = (n: number): string => Math.round(n).toLocaleString('en-GB');
/** Percentage change, or null when there is no base to compare with. */
export const delta = (cur: number | null | undefined, prev: number | null | undefined): number | null =>
  ok(cur) && ok(prev) && prev !== 0 ? ((cur - prev) / Math.abs(prev)) * 100 : null;
export function ago(t: number | null | undefined, now = Date.now()): string {
  if (!ok(t)) return 'never';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
/** A round axis maximum and step (4 steps) at or above v. */
export function niceMax(v: number): { max: number; step: number } {
  if (!ok(v) || v <= 0) return { max: 100, step: 25 };
  const raw = v / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return { max: step * 4, step };
}
export const ukDate = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', ...o });
