'use client';
import './styles.css';
import { useMemo } from 'react';
import type { Permission } from '../types';
import { AppCtx, useApp, useGet, type App } from './api';
import { Exam, Exams } from './exams';
import { PaperSetup } from './paper';
import { Reports } from './reports';
import { Review, SheetView } from './review';
import { Scan } from './scan';

/** All MathScan screens. The host gives the address of the API and of these screens, the part of the address after `base`, and a way to change it. */
export function MathScanApp({ api, base, path, go, camera = false, permissions }: { api: string; base: string; path: string[]; go: (href: string) => void; /** open the camera at once */ camera?: boolean; permissions: Permission[] }) {
  const key = path.join('/'), app = useMemo<App>(() => ({ api, base, path, camera, go: (to) => { go(`${base}${to ? `/${to}` : ''}`); scrollTo(0, 0); }, may: (p) => permissions.includes(p) }), [api, base, key, go, camera, permissions]); // eslint-disable-line
  return <AppCtx.Provider value={app}><Screens /></AppCtx.Provider>;
}
function Screens() {
  const app = useApp(), [a = '', id] = app.path, o = useGet('overview', 20000), tabs = [['scan', 'Scan', 'scan'], ['review', 'Check', 'review'], ['', app.may('manage') || !app.may('scan') ? 'Exams' : 'Papers', 'view'], ['reports', 'Reports', 'view']] as const, uuid = !!id && /^[0-9a-f-]{36}$/.test(id);
  return <><div className="x-seg ms-tabs no-print" style={{ marginBottom: 20 }} role="navigation" aria-label="MathScan">{tabs.filter((t) => app.may(t[2])).map(([p, label]) => <a key={p} href={`${app.base}${p && `/${p}`}`} aria-current={p === (a === 'exams' ? '' : a === 'sheets' || a === 'papers' ? 'scan' : a)} onClick={(e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); app.go(p); }}>{label}{p === 'review' && o.data?.to_check > 0 ? ` ${o.data.to_check}` : ''}</a>)}</div>
    {a === 'exams' && uuid ? <Exam key={id} id={id} /> : a === 'papers' && uuid ? <PaperSetup key={id} scan={id} /> : a === 'sheets' && uuid ? <SheetView key={id} id={id} /> : a === 'scan' ? <Scan /> : a === 'review' ? <Review /> : a === 'reports' ? <Reports /> : <Exams />}</>;
}

