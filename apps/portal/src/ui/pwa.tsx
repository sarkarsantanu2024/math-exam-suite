'use client';
import { useEffect, useState } from 'react';
let deferred: any = null; const subs = new Set<() => void>();
export const installApp = async () => { await deferred?.prompt(); deferred = null; subs.forEach((f) => f()); };
export function useInstall() { const [s, set] = useState({ can: false, ios: false, installed: true }); useEffect(() => { const f = () => { const installed = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone; set({ can: !!deferred, ios: /iphone|ipad/i.test(navigator.userAgent), installed }); }; f(); subs.add(f); return () => { subs.delete(f); }; }, []); return s; }
export function Pwa() {
  const [next, setNext] = useState<ServiceWorker | null>(null), [off, setOff] = useState(false);
  useEffect(() => {
    const prompt = (e: Event) => { e.preventDefault(); deferred = e; subs.forEach((f) => f()); }, net = () => setOff(!navigator.onLine); addEventListener('beforeinstallprompt', prompt); addEventListener('online', net); addEventListener('offline', net); net();
    if (process.env.NODE_ENV === 'production') navigator.serviceWorker?.register('/sw.js').then((r) => { const watch = (w: ServiceWorker | null) => w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) setNext(w); }); if (r.waiting) setNext(r.waiting); r.addEventListener('updatefound', () => watch(r.installing)); }).catch(() => {});
    let moved = false; navigator.serviceWorker?.addEventListener('controllerchange', () => { if (moved) location.reload(); }); const go = () => { moved = true; }; addEventListener('app-update', go);
    return () => { removeEventListener('beforeinstallprompt', prompt); removeEventListener('online', net); removeEventListener('offline', net); removeEventListener('app-update', go); };
  }, []);
  if (next) return <div className="x-snack x-row nowrap" role="status"><span className="x-grow">A new version is ready.</span><button className="x-link" style={{ color: 'inherit' }} onClick={() => { dispatchEvent(new Event('app-update')); next.postMessage('update'); }}>Update</button></div>;
  if (off) return <div className="x-snack" role="status">No connection. Marks you type are kept on this device.</div>;
  return null;
}
