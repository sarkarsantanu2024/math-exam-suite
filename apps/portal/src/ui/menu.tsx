'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
/** A button with a small menu under it. Closes on a choice, a click elsewhere or Escape. */
export function Menu({ label, button, children }: { label: string; button: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } }; addEventListener('pointerdown', out); addEventListener('keydown', esc); return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc); }; }, [open]);
  return <div className="menu" ref={box}><button className="who" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{button}</button>{open && <div className="pop" onClick={(e) => { if ((e.target as Element).closest('a,button')) setOpen(false); }}>{children}</div>}</div>;
}
