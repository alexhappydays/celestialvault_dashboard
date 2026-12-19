import { ArrowUp } from 'lucide-react';

/** A change against the previous period; `invert` when a rise is bad (fees). */
export function Delta({ v, invert = false }: { v: number | null; invert?: boolean }) {
  if (v == null || !Number.isFinite(v)) return null;
  const bad = invert ? v > 0 : v < 0;
  return (
    <span className={`delta ${bad ? 'is-down' : ''}`}>
      <ArrowUp size={12} strokeWidth={2.4} aria-hidden="true" className={v < 0 ? 'rotate-180' : ''} />
      <span className="sr-only">{v < 0 ? 'down ' : 'up '}</span>
      {Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)}%
    </span>
  );
}
