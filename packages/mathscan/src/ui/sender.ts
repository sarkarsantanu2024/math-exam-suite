import { toastError } from '@nexvora/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, useApp } from './api';
import { drop, keep, newId, shrink, waiting, type Waiting } from './queue';
import { heldOn } from './whose';

export type Shot = { blob: Blob; name: string; student?: string; retake?: boolean; batch?: string; cover?: boolean };
/** Sends the pictures of this device to the server, one at a time. A picture leaves the device only after the server has confirmed it. */
export function useSender(onSent: () => void) {
  const { api } = useApp(), [local, setLocal] = useState<Waiting[]>([]), sending = useRef(false), owner = useRef(''), sent = useRef(onSent), /** pages taken here: other examiners scan at the same time */ mine = useRef(new Set<string>()); sent.current = onSent;
  const refresh = useCallback(async () => setLocal(await waiting(owner.current)), []);
  const send = useCallback(async () => {
    if (sending.current || !owner.current) return; sending.current = true;
    try { for (;;) { const w = (await waiting(owner.current)).find((x) => !x.error); if (!w || !navigator.onLine) break; const f = new FormData(); f.append('file', w.blob, w.name); f.append('clientId', w.id); if (w.student) f.append('student', w.student); if (w.retake) f.append('retake', '1'); if (w.batch) f.append('batch', w.batch); if (w.heldOn) f.append('heldOn', w.heldOn); if (w.cover) f.append('cover', '1');
      try { for (const id of (await call<{ ids: string[] }>(`${api}/scans`, 'POST', f)).ids) mine.current.add(id); await drop(w.id); } catch (e: any) { if (e.status === 422 || e.status === 413) { await keep({ ...w, error: e.message }); toastError(e.message); } else break; } // anything else: keep it and try again later
      await refresh(); sent.current(); } } finally { sending.current = false; }
  }, [api, refresh]);
  useEffect(() => { const start = async () => { try { owner.current = localStorage['mathscan:tenant'] ?? ''; await refresh(); const me = await call(`${api}/me`); owner.current = localStorage['mathscan:tenant'] = me.tenant; } catch {} await refresh(); void send(); }; void start(); addEventListener('online', send); const t = setInterval(send, 15000); return () => { removeEventListener('online', send); clearInterval(t); }; }, [api, refresh, send]);
  const add = useCallback(async (s: Shot) => { if (!owner.current) return toastError('Connect once before scanning on this device.'); try { await keep({ id: newId(), owner: owner.current, name: s.name, blob: await shrink(s.blob), at: Date.now(), student: s.student, retake: s.retake, batch: s.batch, cover: s.cover, heldOn: s.batch && heldOn() }); } catch { return toastError('This device has no space left for pictures.'); } await refresh(); void send(); }, [refresh, send]);
  const remove = async (id: string) => { await drop(id); await refresh(); };
  return { local, add, remove, mine };
}
