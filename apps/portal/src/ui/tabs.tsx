'use client';
import { useEffect, useRef, type ReactNode } from 'react';
/** A row of links that scrolls sideways on a phone and always starts with the chosen one in view. */
export function Tabs({ at, children }: { at: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null); useEffect(() => { const r = row.current!, a = r.querySelector<HTMLElement>('[aria-current=true]'); if (a) r.scrollLeft += a.getBoundingClientRect().left - r.getBoundingClientRect().left - (r.clientWidth - a.offsetWidth) / 2; }, [at]);
  return <div ref={row} className="x-seg no-print" style={{ marginBottom: 14, overflowX: 'auto' }}>{children}</div>;
}
