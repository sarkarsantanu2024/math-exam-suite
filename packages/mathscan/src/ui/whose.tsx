import { ask, Check, Field, Sheet, toastError, useBusy } from '@nexvora/ui';
import { useEffect, useState } from 'react';
import { near, type Cover } from '../cover';
import type { Field as Detail, Pupil } from '../types';
import { call, useApp, useGet } from './api';

export const isoToday = () => new Date().toLocaleDateString('en-CA');
const DAY = 'mathscan:heldOn';
/** The exam date chosen last, kept for the pile being scanned. */
export const heldOn = () => { try { return sessionStorage[DAY] || isoToday(); } catch { return isoToday(); } };
export type Who = { ref: string; name: string; code: string; meta?: Record<string, string> };
type Places = { places: { ref: string; name: string }[]; shifts: string[]; levels: string[]; /** levels of the running championship */ cup?: string[] };
const flat = (s: string) => s.toUpperCase().replace(/^\s*\S*\d\S*\s/, '').replace(/[^A-Z]/g, '').replace(/^MMA/, '');
/** Whose copy is this? Asked when the details page was not clear, or was not scanned. What could be read is filled in already. */
export function Whose({ batch, cover, maybe = [], picture, onClose, onDone }: { batch: string; cover?: Cover | null; /** the closest students of the list */ maybe?: Pupil[]; /** later, when the paper is no longer in the hand */ picture?: string; onClose: () => void; onDone: (w: Who) => void }) {
  const { api } = useApp(), pl = useGet<Places>('places'), read = cover?.fields ?? {}, blurry = (k: Detail) => cover && cover.unclear.includes(k) ? 'Not clear on the paper. Please check.' : undefined, [q, setQ] = useState(''), [hits, setHits] = useState<Pupil[] | null>(null), [typed, setTyped] = useState(!!cover && !maybe.length), [day, setDay] = useState(heldOn), [enter, setEnter] = useState(true), [busy, run] = useBusy();
  useEffect(() => { if (q.trim().length < 2) { setHits(null); return; } let gone = false; const t = setTimeout(() => call<Pupil[]>(`${api}/pupils?q=${encodeURIComponent(q)}`).then((r) => { if (!gone) setHits(r); }, (e) => toastError(e.message)), 250); return () => { gone = true; clearTimeout(t); }; }, [api, q]);
  const save = (b: object) => run(async () => { try { sessionStorage[DAY] = day; } catch {} const send = (replace: boolean) => call<Who>(`${api}/batches/${batch}`, 'POST', { ...b, heldOn: day, replace });
    onDone(await send(false).catch(async (e) => { if (e.code !== 'already_checked' || !await ask({ title: 'This student already has a result', body: `${e.message} Use the new copy in its place? The earlier marks are replaced.`, yes: 'Use the new copy', danger: true })) throw e; return send(true); })); });
  const last = () => { try { return JSON.parse(sessionStorage['mathscan:place'] ?? '{}'); } catch { return {}; } }, p = pl.data, place = !p ? '' : p.places.length === 1 ? p.places[0]!.ref : (read.centre ? p.places.map((x) => ({ ref: x.ref, n: near(flat(x.name), flat(` ${read.centre}`)) })).sort((a, b) => b.n - a.n).find((x) => x.n >= 0.6)?.ref : last().place) ?? '';
  const cup = !!p?.cup?.length, levels = cup && enter ? p!.cup! : p?.levels ?? [], shift = p?.shifts.find((s) => read.shift && /\d/.exec(s)?.[0] === /\d/.exec(read.shift)?.[0]) ?? last().shift ?? '', level = levels.find((l) => l === cover?.level) ?? '';
  const choice = (h: Pupil) => <button type="button" key={h.ref} className="ms-hit" disabled={busy} onClick={() => save({ ref: h.ref })}><b>{h.name}</b><small>{[h.code, h.meta.Centre, h.meta.Shift, h.meta.Level].filter(Boolean).join(', ')}</small></button>;
  return <Sheet title={cover ? 'Check the student details' : 'Whose copy is this?'} onClose={onClose} onSubmit={typed ? (f) => { const g = (k: string) => String(f.get(k) ?? ''), b = { name: g('name'), code: g('code'), place: g('place'), shift: g('shift'), level: g('level'), add: cup && enter }; try { sessionStorage['mathscan:place'] = JSON.stringify({ place: b.place, shift: b.shift }); } catch {} void save(b); } : undefined}
    foot={<><button type="button" className="x-btn" onClick={onClose}>Later</button>{typed && <button className="x-btn p" disabled={busy || !p}>Save student</button>}</>}><div className="x-stack">
    {picture && <a className="x-link" style={{ justifySelf: 'start' }} href={picture} target="_blank">Open the scanned page</a>}
    {!typed ? <>{maybe.length > 0 && <div className="x-stack tight"><p className="x-note a">The handwriting is not clear{read.name || read.roll ? `: it looks like ${[read.name, read.roll].filter(Boolean).join(', ')}` : ''}. Is it one of these?</p>{maybe.map(choice)}</div>}
      <Field label="Roll number or name"><input className="x-in" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Start typing" /></Field>{hits?.map(choice)}{hits && !hits.length && <p className="x-soft">No student matches.</p>}
      <button type="button" className="x-link" style={{ justifySelf: 'start' }} onClick={() => setTyped(true)}>Not in the list? Fill in the details</button></>
      : !p ? <div className="x-bar" /> : <>{cover && <p className="x-note a">This student is not in the list. Check what was read, and correct it.</p>}<Field label="Student name" hint={blurry('name')}><input className="x-in" name="name" required minLength={2} maxLength={100} defaultValue={read.name ?? (/\d/.test(q) ? '' : q)} autoComplete="off" /></Field>
        <div className="x-grid2"><Field label="Roll number" hint={blurry('roll')}><input className="x-in" name="code" maxLength={40} defaultValue={read.roll ?? (/\d/.test(q) ? q : '')} autoComplete="off" /></Field><Field label="Level"><select className="x-in" key={`${enter}`} name="level" required={cup && enter} defaultValue={level}><option value="">{cup && enter ? 'Choose' : 'None'}</option>{levels.map((l) => <option key={l}>{l}</option>)}</select></Field></div>
        <Field label="Centre name" hint={read.centre && blurry('centre') ? `Read as ${read.centre}. Please check.` : blurry('centre')}><select className="x-in" name="place" required defaultValue={place}><option value="" disabled>Choose</option>{p.places.map((x) => <option key={x.ref} value={x.ref}>{x.name}</option>)}</select></Field><Field label="Shift"><select className="x-in" name="shift" required={cup && enter} defaultValue={shift}><option value="">{cup && enter ? 'Choose' : 'None'}</option>{p.shifts.map((s) => <option key={s}>{s}</option>)}</select></Field>
        {cup && <Check checked={enter} onChange={(e) => setEnter(e.target.checked)} label="Add this student to the championship, so the marks go to the results" />}
        <button type="button" className="x-link" style={{ justifySelf: 'start' }} onClick={() => setTyped(false)}>Choose from the list instead</button></>}
    <Field label="Exam date"><input className="x-in" type="date" required value={day} max={isoToday()} onChange={(e) => e.target.value && setDay(e.target.value)} /></Field></div></Sheet>;
}
