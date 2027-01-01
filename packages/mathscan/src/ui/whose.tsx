import { ask, Field, Sheet, toastError, useBusy } from '@nexvora/ui';
import { useEffect, useState } from 'react';
import { call, useApp, useGet } from './api';

export const isoToday = () => new Date().toLocaleDateString('en-CA');
const DAY = 'mathscan:heldOn';
/** The exam date chosen last, kept for the pile being scanned. */
export const heldOn = () => { try { return sessionStorage[DAY] || isoToday(); } catch { return isoToday(); } };
type Who = { name: string; code: string };
/** Whose copy is this? Shown only when no student was scanned before the answer sheets. */
export function Whose({ batch, picture, onClose, onDone }: { batch: string; /** later, from the list, when the paper is no longer in the hand */ picture?: string; onClose: () => void; onDone: (w: Who) => void }) {
  const { api } = useApp(), pl = useGet<{ places: { ref: string; name: string }[]; shifts: string[]; levels: string[] }>('places'), [q, setQ] = useState(''), [hits, setHits] = useState<any[] | null>(null), [typed, setTyped] = useState(false), [day, setDay] = useState(heldOn), [busy, run] = useBusy();
  useEffect(() => { if (q.trim().length < 2) { setHits(null); return; } let gone = false; const t = setTimeout(() => call<any[]>(`${api}/pupils?q=${encodeURIComponent(q)}`).then((r) => { if (!gone) setHits(r); }, (e) => toastError(e.message)), 250); return () => { gone = true; clearTimeout(t); }; }, [api, q]);
  const save = (b: object) => run(async () => { try { sessionStorage[DAY] = day; } catch {} const send = (replace: boolean) => call<Who>(`${api}/batches/${batch}`, 'POST', { ...b, heldOn: day, replace });
    onDone(await send(false).catch(async (e) => { if (e.code !== 'already_checked' || !await ask({ title: 'This student already has a result', body: `${e.message} Use the new copy in its place? The earlier marks are replaced.`, yes: 'Use the new copy', danger: true })) throw e; return send(true); })); });
  const only = pl.data?.places.length === 1 ? pl.data.places[0]!.ref : '', last = () => { try { return JSON.parse(sessionStorage['mathscan:place'] ?? '{}'); } catch { return {}; } };
  return <Sheet title="Whose copy is this?" onClose={onClose} onSubmit={typed ? (f) => { const g = (k: string) => String(f.get(k) ?? ''), b = { name: g('name'), code: g('code'), place: g('place'), shift: g('shift'), level: g('level') }; try { sessionStorage['mathscan:place'] = JSON.stringify({ place: b.place, shift: b.shift }); } catch {} void save(b); } : undefined}
    foot={<><button type="button" className="x-btn" onClick={onClose}>Later</button>{typed && <button className="x-btn p" disabled={busy || !pl.data}>Save student</button>}</>}><div className="x-stack">
    {picture && <a className="x-link" style={{ justifySelf: 'start' }} href={picture} target="_blank">Open the scanned page</a>}
    <Field label="Exam date"><input className="x-in" type="date" required value={day} max={isoToday()} onChange={(e) => e.target.value && setDay(e.target.value)} /></Field>
    {!typed ? <><Field label="Student code or name"><input className="x-in" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Start typing" /></Field>
      {hits?.map((h) => <button type="button" key={h.ref} className="ms-hit" disabled={busy} onClick={() => save({ ref: h.ref })}><b>{h.name}</b><small>{[h.code, h.meta.Centre, h.meta.Shift, h.meta.Level].filter(Boolean).join(', ')}</small></button>)}{hits && !hits.length && <p className="x-soft">No student matches.</p>}
      <button type="button" className="x-link" style={{ justifySelf: 'start' }} onClick={() => setTyped(true)}>Not in the list? Fill in the details</button></>
      : !pl.data ? <div className="x-bar" /> : <><Field label="Student name"><input className="x-in" name="name" required minLength={2} maxLength={120} defaultValue={/\d/.test(q) ? '' : q} autoComplete="off" /></Field><div className="x-grid2"><Field label="Student code"><input className="x-in" name="code" maxLength={40} defaultValue={/\d/.test(q) ? q : ''} autoComplete="off" /></Field><Field label="Level"><input className="x-in" name="level" maxLength={40} list="ms-levels" autoComplete="off" /><datalist id="ms-levels">{pl.data.levels.map((l) => <option key={l} value={l} />)}</datalist></Field></div>
        <Field label="Centre name"><select className="x-in" name="place" required defaultValue={only || last().place || ''}><option value="" disabled>Choose</option>{pl.data.places.map((p) => <option key={p.ref} value={p.ref}>{p.name}</option>)}</select></Field><Field label="Shift"><select className="x-in" name="shift" defaultValue={last().shift ?? ''}><option value="">None</option>{pl.data.shifts.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <button type="button" className="x-link" style={{ justifySelf: 'start' }} onClick={() => setTyped(false)}>Choose from the list instead</button></>}</div></Sheet>;
}
