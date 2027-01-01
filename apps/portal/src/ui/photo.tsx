'use client';
import { Sheet } from '@nexvora/ui'; import { User, ZoomIn, ZoomOut } from 'lucide-react'; import { useLayoutEffect, useRef, useState } from 'react';
export const photoUrl = (id: string, v: string) => `/api/photo/${id}?v=${v}`;
/** The small picture in a list. A tap opens it large. */
export function Photo({ id, v, name, onOpen }: { id: string; v: string | null; name: string; onOpen: () => void }) {
  return v ? <button type="button" className="face" aria-label={`Photo of ${name}`} onClick={onOpen}><img src={photoUrl(id, v)} alt="" loading="lazy" /></button> : <span className="face none" title="No photo"><User size={18} /></span>;
}
const STEPS = [1, 1.5, 2, 3, 4];
/** Large photo: buttons, mouse wheel or a double tap to zoom, drag to move. */
export function PhotoZoom({ id, v, name, sub, onClose }: { id: string; v: string; name: string; sub: string; onClose: () => void }) {
  const [z, setZ] = useState(1), box = useRef<HTMLDivElement>(null), was = useRef(1), drag = useRef<{ x: number; y: number; l: number; t: number } | null>(null), step = (d: 1 | -1) => setZ((n) => STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(n) + d))]!);
  useLayoutEffect(() => { const b = box.current!, k = z / was.current; b.scrollLeft = (b.scrollLeft + b.clientWidth / 2) * k - b.clientWidth / 2; b.scrollTop = (b.scrollTop + b.clientHeight / 2) * k - b.clientHeight / 2; was.current = z; }, [z]); // the middle stays in the middle
  useLayoutEffect(() => { const b = box.current!; let at = 0; const wheel = (e: WheelEvent) => { e.preventDefault(); if (e.timeStamp - at < 120) return; at = e.timeStamp; step(e.deltaY < 0 ? 1 : -1); }; b.addEventListener('wheel', wheel, { passive: false }); return () => b.removeEventListener('wheel', wheel); }, []);
  return <Sheet title={name} onClose={onClose} foot={<><button type="button" className="x-btn" disabled={z === STEPS[0]} onClick={() => step(-1)}><ZoomOut size={18} />Smaller</button><button type="button" className="x-btn" disabled={z === STEPS.at(-1)} onClick={() => step(1)}><ZoomIn size={18} />Larger</button></>}><div className="x-stack tight"><p className="x-soft">{sub}<span aria-live="polite"> · {Math.round(z * 100)}%</span></p>
    <div ref={box} className="x-wide zoom" onDoubleClick={() => setZ(z === 1 ? 2 : 1)} onPointerDown={(e) => { if (e.pointerType === 'mouse') { drag.current = { x: e.clientX, y: e.clientY, l: box.current!.scrollLeft, t: box.current!.scrollTop }; e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={(e) => { const d = drag.current; if (d) { box.current!.scrollLeft = d.l - (e.clientX - d.x); box.current!.scrollTop = d.t - (e.clientY - d.y); } }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}><div style={{ width: `${z * 100}%`, height: `${z * 100}%` }}><img src={photoUrl(id, v)} alt={`Photo of ${name}`} draggable={false} /></div></div></div></Sheet>;
}
