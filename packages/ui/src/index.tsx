'use client';
import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

// ---- messages ----
type Snack = { text: string; bad?: boolean }; type Ask = { title: string; body?: string; yes?: string; danger?: boolean };
let showSnack: (s: Snack) => void = () => {}, showAsk: (a: Ask) => Promise<boolean> = async () => false;
export const toast = (text: string) => showSnack({ text });
export const toastError = (text: string) => showSnack({ text, bad: true });
/** Confirmation dialog as a promise: if (await ask({...})) */
export const ask = (a: Ask) => showAsk(a);
/** Mount once near the root. */
export function Messages() {
  const [snack, setSnack] = useState<Snack | null>(null), [q, setQ] = useState<(Ask & { done: (v: boolean) => void }) | null>(null), dlg = useRef<HTMLDialogElement>(null), pop = useRef<HTMLDivElement>(null);
  useEffect(() => { showSnack = setSnack; showAsk = (a) => new Promise((done) => setQ({ ...a, done })); }, []);
  useEffect(() => { if (!snack) return; try { pop.current?.showPopover(); } catch {} const t = setTimeout(() => setSnack(null), snack.bad ? 7000 : 3500); return () => clearTimeout(t); }, [snack]);
  useEffect(() => { if (q) dlg.current?.showModal(); }, [q]);
  const end = (v: boolean) => { q?.done(v); dlg.current?.close(); setQ(null); };
  return <>{snack && <div ref={pop} popover="manual" key={snack.text} role="status" className={`x-snack${snack.bad ? ' bad' : ''}`}>{snack.text}</div>}
    {q && <dialog ref={dlg} className="x-ask" onCancel={(e) => { e.preventDefault(); end(false); }}><h2>{q.title}</h2>{q.body && <p className="x-soft">{q.body}</p>}<div className="x-row x-end"><button className="x-btn t" onClick={() => end(false)}>Cancel</button><button autoFocus className={`x-btn ${q.danger ? 'd' : 'p'}`} onClick={() => end(true)}>{q.yes ?? 'Continue'}</button></div></dialog>}</>;
}

/** Side panel on desktop, bottom sheet on a phone. The phone's Back button closes it. */
export function Sheet({ title, onClose, children, foot, onSubmit }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; onSubmit?: (data: FormData) => void }) {
  const ref = useRef<HTMLDialogElement>(null), close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const d = ref.current!; if (!d.open) d.showModal(); const token = Math.random().toString(36); let popped = false;
    const t = setTimeout(() => history.pushState({ ...history.state, sheet: token }, '')); // later, because React's development double mount would otherwise go back and close the sheet at once
    const pop = () => { popped = true; close.current(); }; addEventListener('popstate', pop);
    return () => { clearTimeout(t); removeEventListener('popstate', pop); if (!popped && history.state?.sheet === token) history.back(); };
  }, []);
  const drag = useRef<number | null>(null);
  const inner = <><div className="body">{children}</div>{foot && <footer>{foot}</footer>}</>;
  return <dialog ref={ref} className="x-sheet" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    <header onTouchStart={(e) => { drag.current = e.touches[0]!.clientY; }} onTouchEnd={(e) => { if (drag.current !== null && e.changedTouches[0]!.clientY - drag.current > 70) onClose(); drag.current = null; }}><h2>{title}</h2><button type="button" className="x-icon" aria-label="Close" onClick={onClose}><X size={20} /></button></header>
    {onSubmit ? <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); onSubmit(new FormData(e.currentTarget)); }}>{inner}</form> : inner}</dialog>;
}

export const Field = ({ label, hint, full, children }: { label: string; hint?: ReactNode; full?: boolean; children: ReactNode }) => <label className={`x-field${full ? ' x-full' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export const Check = ({ label, ...p }: { label: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) => <label className="x-check"><input type="checkbox" {...p} /><span>{label}</span></label>;
export const Tag = ({ tone, children }: { tone?: 'g' | 'r' | 'a'; children: ReactNode }) => <span className={`x-tag ${tone ?? ''}`}>{children}</span>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="x-empty"><b>{title}</b>{children}</div>;
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [v, set] = useState(value), first = useRef(true); useEffect(() => { if (first.current) { first.current = false; return; } const t = setTimeout(() => onChange(v), 350); return () => clearTimeout(t); }, [v]); // eslint-disable-line
  return <div className="x-search"><Search size={18} /><input className="x-in" type="search" enterKeyHint="search" aria-label={placeholder} placeholder={placeholder} value={v} onChange={(e) => set(e.target.value)} /></div>;
}

/** m: where a cell goes on a phone. title and sub stack on the left, end sits right, anything else shows only on a wide screen. */
export type Col<T> = { label: string; num?: boolean; m?: 'title' | 'sub' | 'end'; cell: (r: T) => ReactNode };
export function List<T extends { id: string }>({ cols, rows, onOpen, empty }: { cols: Col<T>[]; rows: T[]; onOpen?: (r: T) => void; empty?: ReactNode }) {
  if (!rows.length) return <>{empty ?? <Empty title="Nothing here yet" />}</>;
  return <div className="x-list"><table className="x-tbl"><thead><tr>{cols.map((c, i) => <th key={i} className={c.num ? 'n' : ''}>{c.label}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id} {...(onOpen ? { 'data-go': '', tabIndex: 0, onClick: (e: any) => { if (!e.target.closest('button,a,input,select')) onOpen(r); }, onKeyDown: (e: any) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } } : {})}>{cols.map((c, i) => <td key={i} className={`${c.num ? 'n' : ''} ${c.m ?? ''}`}>{c.cell(r)}</td>)}</tr>)}</tbody></table></div>;
}
/** Any report table. The first column stays in view while the rest scrolls sideways. */
export function Wide({ columns, rows, first }: { columns: { key: string; label: string; num?: boolean }[]; rows: Record<string, any>[]; first?: string }) {
  if (!rows.length) return <Empty title="No rows for this filter">Change the filter to see more.</Empty>;
  const cols = first ? [...columns.filter((c) => c.key === first), ...columns.filter((c) => c.key !== first)] : columns;
  return <div className="x-wide" tabIndex={0} role="region" aria-label="Report table, scrolls sideways"><table className="x-tbl"><thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? 'n' : ''}>{c.label.trim()}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.key} className={c.num ? 'n' : ''}>{r[c.key] ?? ''}</td>)}</tr>)}</tbody></table></div>;
}
/** Runs an async action once at a time and reports failures. */
export function useBusy() { const [busy, set] = useState(false); const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => { set(true); try { return await fn(); } catch (e: any) { toastError(navigator.onLine ? (e?.message ?? 'Something went wrong') : 'You are offline. Try again when the connection is back.'); } finally { set(false); } }, []); return [busy, run] as const; }
