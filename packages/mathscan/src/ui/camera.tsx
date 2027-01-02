import { toastError } from '@nexvora/ui';
import { Check, Loader, Search, TriangleAlert, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Cover } from '../cover';
import type { Pupil } from '../types';
import { parseCode } from '../codes';
import { call, useApp, useGet } from './api';
import { newId, shrink, type Waiting } from './queue';
import { readQr, readQrFrom } from './qr';
import type { Shot } from './sender';
import { heldOn, Whose } from './whose';

export type Details = { batch: string; cover: Cover | null; student: Pupil | null; maybe: Pupil[] };
/** A student on the camera screen. token: from the code on a printed student page. */
type Student = { token: string; name: string; code: string; meta?: Record<string, string>; level?: string; exam?: string; plain?: string | null; pages?: number; done: number[]; status?: string };
type Say = { bad?: boolean; title: string; body?: string; act?: { label: string; go: () => void }[] };
/** One student from opening the camera to Stop. loose: pages without any code. asked: the details page could not tell who it is. */
type Run = { id: string; step: 'details' | 'answers'; pages: number; loose: number };
export type Again = { batch: string | null; token: string | null; name: string; code: string; /** the new pages take the place of the old ones */ retake: boolean };

/** Step 1 the page with the student's details, step 2 the answer sheets one by one, then Stop. */
export function Cam({ again, sender, onClose }: { again?: Again; sender: { local: Waiting[]; add: (s: Shot) => Promise<unknown>; mine: React.RefObject<Set<string>> }; onClose: (taken: boolean) => void }) {
  const { api, may } = useApp(), dlg = useRef<HTMLDialogElement>(null), video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), taken = useRef(false), end = useRef(() => {}), lock = useRef(false), [n, setN] = useState(0), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  end.current = () => onClose(taken.current);
  const [light, setLight] = useState<boolean | null>(null), torch = (on: boolean) => stream.current?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on } as any] }).then(() => setLight(on), () => setLight(null));
  const first = useRef<Run>({ id: again?.batch ?? newId(), step: again ? 'answers' : 'details', pages: 0, loose: 0 }), go = useRef(first.current), [on, setOn] = useState(first.current), set = (r: Run) => { go.current = r; setOn(r); };
  const known = useRef<Student | null>(again ? { token: again.token ?? '', name: again.name, code: again.code, done: [] } : null), [who, setWho] = useState(known.current), put = (s: Student | null) => { known.current = s; setWho(s); };
  const [say, setSay] = useState<Say | null>(null), [reading, setReading] = useState(false), [ask, setAsk] = useState<(Partial<Details> & { /** close the camera afterwards */ last?: boolean }) | null>(null), no = (s: Say) => { navigator.vibrate?.([90, 60, 90]); setSay({ bad: true, ...s }); };
  const fresh = () => { put(null); setSay(null); set({ id: newId(), step: 'details', pages: 0, loose: 0 }); };

  // what the server made of the pages taken here
  const list = useGet<{ rows: any[] }>(n ? 'rows?size=8' : null), { load } = list, mine = (list.data?.rows ?? []).filter((r) => r.pages.some((p: any) => sender.mine.current.has(p.id))), now = mine.find((r) => r.batch === on.id) ?? (who?.token ? mine.find((r) => r.code === who.code) : undefined);
  const mypages = mine.flatMap((r) => r.pages as any[]).filter((p) => sender.mine.current.has(p.id)), left = mypages.filter((p) => p.status === 'queued' || p.status === 'processing').length + sender.local.filter((w) => !w.error).length, failed = mypages.filter((p) => p.status === 'failed' && p.code !== 'who_first'), bad = failed.at(-1);
  useEffect(() => { if (!n) return; const t = setInterval(() => { if (!document.hidden) void load(); }, left ? 1500 : 4000); return () => clearInterval(t); }, [n > 0, left > 0, load]); // eslint-disable-line
  useEffect(() => { if (failed.length) navigator.vibrate?.([90, 60, 90]); }, [failed.length]);

  /** Fills in centre, shift and the pages that are already in. The name from the code is enough to go on without a connection. */
  const coded = useCallback(async (token: string) => { try { const d = await call<Student>(`${api}/student?code=${encodeURIComponent(token)}`), s = known.current; if (s?.token !== token) return; put({ ...d, done: [...new Set([...d.done, ...s.done])] }); if (d.status === 'finalized') setSay({ bad: true, title: `${d.name} already has a result`, body: 'Go on only if this copy should replace it. You are asked first.' }); } catch (e: any) { if (e.status === 404 && known.current?.token === token) { put(null); no({ title: 'Unknown student page', body: e.message }); } } }, [api]);
  const student = useCallback((s: Student) => { if (again || known.current?.token === s.token) return; set({ id: newId(), step: 'answers', pages: 0, loose: 0 }); put(s); setSay(null); navigator.vibrate?.(60); void coded(s.token); }, [coded, again]);
  useEffect(() => { if (problem) return; let gone = false, t: any; const look = async () => { const v = video.current; try { if (v?.videoWidth && !document.hidden) { const c = parseCode(await readQr(v, 900)); if (!gone && c?.kind === 'student') student({ token: c.token, name: c.name, code: c.code, done: [] }); } } catch {} if (!gone) t = setTimeout(look, 350); }; t = setTimeout(look, 600); return () => { gone = true; clearTimeout(t); }; }, [problem, student]); // a printed code needs no picture

  useEffect(() => { let held: any, gone = false; const stay = () => { if (!document.hidden) (navigator as any).wakeLock?.request('screen').then((l: any) => { if (gone) void l.release(); else held = l; }, () => {}); }; stay(); document.addEventListener('visibilitychange', stay); return () => { gone = true; document.removeEventListener('visibilitychange', stay); void held?.release(); }; }, []); // the screen stays on during a pile of sheets
  useEffect(() => { let gone = false; if (!dlg.current!.open) dlg.current!.showModal(); const later = setTimeout(() => history.pushState({ ...history.state, cam: 1 }, '')); let popped = false; const pop = () => { if (history.state?.cam) return; /* only the popup above the camera was closed */ popped = true; end.current(); }; addEventListener('popstate', pop);
    if (!navigator.mediaDevices?.getUserMedia) setProblem('The camera only works on a secure (https) address.');
    else navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }).then((s) => { if (gone) return s.getTracks().forEach((t) => t.stop()); stream.current = s; video.current!.srcObject = s; void video.current!.play().catch(() => {}); if ((s.getVideoTracks()[0]?.getCapabilities?.() as any)?.torch) setLight(false); }, () => setProblem('The camera could not be opened. Allow the camera for this site in the browser, then open it again.'));
    return () => { gone = true; clearTimeout(later); stream.current?.getTracks().forEach((t) => t.stop()); removeEventListener('popstate', pop); if (!popped && history.state?.cam) history.back(); }; }, []);

  const [auto, setAuto] = useState(() => { try { return localStorage['mathscan:auto'] !== '0'; } catch { return true; } }), alone = useRef(false), shootRef = useRef<() => Promise<void>>(async () => {}), seen = useRef<Float32Array | null>(null), wait = !!ask || !!problem || reading || !!say?.act;
  // Moving over the sheets: a picture is taken as soon as the phone is held still over something new. A tap still takes one at any time.
  useEffect(() => { if (!auto || wait) return; const c = document.createElement('canvas'); c.width = 96; c.height = 72; const x = c.getContext('2d', { willReadFrequently: true })!; let before: Float32Array | null = null, still = 0;
    const look = () => { const v = video.current; if (!v?.videoWidth || document.hidden || lock.current) return; x.drawImage(v, 0, 0, 96, 72); const d = x.getImageData(0, 0, 96, 72).data, g = new Float32Array(96 * 72); let mean = 0, edge = 0; for (let i = 0; i < g.length; i++) { g[i] = d[i * 4]! * 0.3 + d[i * 4 + 1]! * 0.6 + d[i * 4 + 2]! * 0.1; mean += g[i]! / g.length; } for (let i = 1; i < g.length; i++) if (Math.abs(g[i]! - g[i - 1]!) > 14) edge++; for (let i = 0; i < g.length; i++) g[i]! -= mean;
      const off = (a: Float32Array | null) => { if (!a) return 99; let n = 0; for (let i = 0; i < g.length; i++) n += Math.abs(g[i]! - a[i]!); return n / g.length; };
      still = off(before) < 4 ? still + 1 : 0; before = g; if (still < 3 || mean < 50 || edge < g.length * 0.05 || off(seen.current) < 9) return; seen.current = g; still = 0; alone.current = true; void shootRef.current(); };
    const t = setInterval(look, 260); return () => clearInterval(t); }, [auto, wait]);
  const shoot = async () => { const self = alone.current; alone.current = false; const v = video.current!, track = stream.current?.getVideoTracks()[0]; if (lock.current || problem || reading || ask || !track || !v.videoWidth) return; lock.current = true; setBusy(true); try { let b: Blob | null = null; const IC = (window as any).ImageCapture; // full sensor resolution where the browser offers it
      if (IC) b = await new IC(track).takePhoto().catch(() => null); if (!b || !/jpeg|png|webp/.test(b.type)) { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d')!.drawImage(v, 0, 0); b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.93)); }
      if (b) await take(b, self); } finally { lock.current = false; setBusy(false); } };
  shootRef.current = shoot;
  const shot = (b: Blob, o: Partial<Shot> = {}, self = false) => { const r = go.current; taken.current = true; set({ ...r, step: 'answers', pages: r.pages + (o.cover ? 0 : 1), loose: r.loose + (o.batch ? 1 : 0) }); navigator.vibrate?.(30); setSay(null); setN((x) => x + 1); void sender.add({ blob: b, name: `${self ? 'auto' : 'camera'}-${n + 1}.jpg`, ...(again?.retake && { retake: true }), ...o }); };
  const answers = () => { setSay(null); set({ ...go.current, step: 'answers' }); };

  /** Reads the details page while the phone is still over it. */
  const details = async (b: Blob) => {
    const id = go.current.id, f = new FormData(); f.append('file', await shrink(b), 'details.jpg'); f.append('clientId', newId()); f.append('batch', id); f.append('heldOn', heldOn()); setSay(null); setReading(true);
    try { const d = await call<{ id: string; waiting: boolean } & Details>(`${api}/cover`, 'POST', f); if (go.current.id !== id) return; taken.current = true; sender.mine.current.add(d.id); setN((x) => x + 1); navigator.vibrate?.(60);
      if (d.waiting) { set({ ...go.current, step: 'answers' }); setSay({ title: 'Details page kept', body: 'It is read in a moment. Go on with the answer sheets.' }); } else if (d.student) chosen(d.student); else setAsk(d);
    } catch (e: any) { if (go.current.id !== id) return; if (!e.status || e.status >= 500) return shot(b, { batch: id, cover: true }); // no connection: it waits on this device
      no({ title: 'No details found', body: e.message, act: [{ label: 'Take it again', go: () => { seen.current = null; setSay(null); } }, { label: 'No details page', go: answers }] }); } finally { setReading(false); } };
  /** The student is known. Someone who already has a result is not scanned again without a yes. */
  const chosen = (s: { ref: string; name: string; code: string; meta?: Record<string, string>; result?: Pupil['result'] }) => { put({ token: '', name: s.name, code: s.code, meta: s.meta, level: s.meta?.Level, done: [] }); set({ ...go.current, step: 'answers' }); const r = s.result, id = go.current.id, leave = () => { void call(`${api}/rows/${id}`, 'DELETE').catch(() => {}); fresh(); };
    if (!r) return setSay(null);
    no({ title: `${s.name} already has a result: ${r.marks} / ${r.max}`, body: r.published ? 'It is published. The head office takes it back in Results before a new scan can replace it.' : 'Scan again only when the new copy should take its place.', act: [{ label: r.published ? 'Next student' : 'Keep the old result', go: leave }, ...(r.published ? [] : [{ label: 'Scan again', go: () => void call(`${api}/batches/${id}`, 'POST', { ref: s.ref, heldOn: heldOn(), replace: true }).then(() => setSay(null), (e) => toastError(e.message)) }])] }); };
  const take = async (b: Blob, self: boolean) => { const c = parseCode(await readQrFrom(b)), s = known.current, r = go.current;
    if (c?.kind === 'student') return student({ token: c.token, name: c.name, code: c.code, done: [] });
    if (r.step === 'details' && !c) return details(b);
    if (c?.kind !== 'plain') return shot(b, c ? {} : s?.token ? { student: s.token, batch: again ? undefined : r.id } : { batch: r.id }, self && !c); // a name on the sheet, or a code only the server may be able to read
    if (!s?.token) return no({ title: 'Scan the student page first', body: 'This sheet has no name on it.' });
    if (s.plain && s.plain !== c.token) return no({ title: 'This sheet is from another paper', body: `${s.name} writes ${s.exam}.` });
    if (!again && s.status !== 'finalized' && s.done.includes(c.page)) return self ? undefined : no({ title: `Page ${c.page + 1} of ${s.name} is already taken`, body: 'Next student? Scan their student page first.', act: [{ label: `Replace page ${c.page + 1}`, go: () => shot(b, { student: s.token, retake: true }) }, { label: 'Close', go: () => setSay(null) }] });
    put({ ...s, done: [...s.done, c.page] }); shot(b, { student: s.token }); };
  /** Ends this student. Without a name it asks whose copy it is. */
  const stop = () => { navigator.vibrate?.([40, 50, 40]); if (go.current.loose && !known.current) return setAsk({ batch: go.current.id, cover: null, maybe: [], last: true }); onClose(taken.current); };
  const named = (w: { ref: string; name: string; code: string; meta?: Record<string, string> }) => { const last = ask?.last; setAsk(null); put({ token: '', name: w.name, code: w.code, meta: w.meta, level: w.meta?.Level, done: [] }); set({ ...go.current, step: 'answers' }); if (last) onClose(true); };

  const step1 = on.step === 'details', state = reading ? 'Reading the details' : left > 0 ? (navigator.onLine ? `Checking ${left} ${left > 1 ? 'pages' : 'page'}` : 'Kept on this phone') : !who && mypages.some((p) => p.code === 'who_first') ? 'Checked as soon as you say whose copy it is' : now && now.have ? [now.have < now.need ? `${now.have} of ${now.need} answers` : `${now.have} answers read`, now.to_check > 0 && `${now.to_check} not clear`].filter(Boolean).join(', ') : auto ? 'Hold still, it takes the picture itself' : step1 ? 'Tap the picture to take it' : 'Tap the picture for each page';
  const told: Say | null = say ?? (bad && !reading ? { bad: true, title: bad.code === 'other_student' ? 'Next student?' : bad.code === 'corners_missing' ? 'Nothing to read here' : ['already_final', 'page_taken'].includes(bad.code) ? 'Already has a result' : 'Take this page again', body: ['already_final', 'page_taken'].includes(bad.code) ? 'You are asked about it after Stop.' : bad.error } : null);
  return <><dialog ref={dlg} className="ms-cam live" aria-label="Camera" onCancel={(e) => { e.preventDefault(); end.current(); }}><video ref={video} playsInline muted onClick={() => void shoot()} />{problem ? <p className="hint" role="alert" style={{ padding: 24, top: '30%' }}>{problem}</p> : <><div className={`frame${busy ? ' snap' : ''}`} />
    <div className={`stu${who ? ' on' : ''}`} aria-live="polite">{step1 ? <><span><b><i className="step">1</i>Scan the details page</b><small>The page with name, roll number and centre</small></span><button className="x-btn s" disabled={reading} onClick={answers}>No details page</button></> : who ? <><span><b><i className="step">{again ? '↻' : <Check size={13} />}</i>{who.name}</b><small>{who.code}{who.level && <strong>{[who.meta?.Shift, who.level].filter(Boolean).join(' · ')}</strong>}</small>{who.meta?.Centre && <small className="place">{who.meta.Centre}</small>}{!!who.pages && <small className="pages">{who.done.length >= who.pages ? 'All pages taken. Press Stop' : Array.from({ length: who.pages }, (_, i) => <i key={i} className={who.done.includes(i) ? 'ok' : undefined}>Page {i + 1}</i>)}</small>}</span>{!again && !who.token && <button className="x-btn s" onClick={() => setAsk({ batch: on.id })}>Change</button>}</> : <><span><b><i className="step">2</i>Scan the answer sheets</b><small>One by one, from any side. Press Stop after the last one</small></span><button className="x-btn s icon" aria-label="Choose the student" title="Choose the student" onClick={() => setAsk({ batch: on.id })}><Search size={20} /></button></>}</div></>}
    {!problem && <button className="auto" aria-pressed={auto} onClick={() => { try { localStorage['mathscan:auto'] = auto ? '0' : '1'; } catch {} setAuto(!auto); }}>Automatic {auto ? 'on' : 'off'}</button>}
    {light !== null && <button className={`light${light ? ' on' : ''}`} aria-label="Light" aria-pressed={light} onClick={() => torch(!light)}><Zap size={22} /></button>}
    {reading ? <div className="told" role="status"><Loader size={20} /><span><b>Reading the details</b></span></div> : told && <div className={`told${told.bad ? ' bad' : ''}`} role="alert">{told.bad ? <TriangleAlert size={20} /> : <Check size={20} />}<span><b>{told.title}</b>{told.body && <small>{told.body}</small>}{told.act && <span className="two">{told.act.map((a) => <button key={a.label} className="x-btn s" onClick={a.go}>{a.label}</button>)}</span>}</span></div>}
    <div className="bar"><span className="state x-num" role="status"><b>{step1 ? 'Step 1 of 2' : `${on.pages} answer ${on.pages === 1 ? 'page' : 'pages'}`}</b><small>{state}</small></span><button className="shot" aria-label="Take picture" disabled={busy || reading || !!problem} onClick={shoot} /><span className="end">{step1 && !taken.current || problem ? <button className="x-btn s" onClick={() => end.current()}>Close</button> : <button className="x-btn s stop" disabled={busy || reading} onClick={stop}>Stop</button>}</span></div></dialog>
    {ask && <Whose batch={ask.batch ?? on.id} cover={ask.cover} maybe={ask.maybe} onClose={() => { const last = ask.last; setAsk(null); if (last) onClose(true); else if (step1) answers(); }} onDone={named} />}</>;
}
