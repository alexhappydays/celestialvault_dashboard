import type { ReactNode } from 'react';

export function Field({ label, children, hint, wide = false }: { label: string; children: ReactNode; hint?: ReactNode; wide?: boolean }) {
  return (
    <label className={`grid min-w-0 gap-1.5 ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="muted text-[12.5px] font-semibold">{label}</span>
      {children}
      {hint ? <span className="faint text-[12px]">{hint}</span> : null}
    </label>
  );
}
/** A titled row with a description and a control on the right. */
export function Row({ title, desc, children }: { title: ReactNode; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <span className="grid min-w-0 flex-1 basis-[220px] gap-px"><b className="font-semibold">{title}</b>{desc ? <small className="faint text-[12.5px]">{desc}</small> : null}</span>
      {children}
    </div>
  );
}
