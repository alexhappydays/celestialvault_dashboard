/** The Celestial Vault mark: a vault door's wheel, three spokes with knobs inside a rim. */
export function VaultMark({ className = '' }: { className?: string }) {
  const spokes = [90, 210, 330].map((a) => (a * Math.PI) / 180);
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="2.6" strokeWidth="1.7" />
      {spokes.map((a, i) => {
        const x1 = 12 + Math.cos(a) * 2.6, y1 = 12 - Math.sin(a) * 2.6, x2 = 12 + Math.cos(a) * 6.4, y2 = 12 - Math.sin(a) * 6.4;
        return <g key={i}><line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="1.7" /><circle cx={x2} cy={y2} r="1.35" fill="currentColor" stroke="none" /></g>;
      })}
    </svg>
  );
}
