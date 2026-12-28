'use client';
import './styles.css';
import { useMemo } from 'react';
import type { Permission } from '../types';
import { AppCtx, useApp, useGet, type App } from './api';
import { Exam, Exams } from './exams';
import { Reports } from './reports';
import { Review, SheetView } from './review';
import { Scan } from './scan';

/** All MathScan screens. The host gives the address of the API and of these screens, the part of the address after `base`, and a way to change it. */
export function MathScanApp({ api, base, path, go, permissions }: { api: string; base: string; path: string[]; go: (href: string) => void; permissions: Permission[] }) {
  const key = path.join('/'), app = useMemo<App>(() => ({ api, base, path, go: (to) => { go(`${base}${to ? `/${to}` : ''}`); scrollTo(0, 0); }, may: (p) => permissions.includes(p) }), [api, base, key, go, permissions]); // eslint-disable-line
  return <AppCtx.Provider value={app}><Screens /></AppCtx.Provider>;
}
function Screens() {
  const app = useApp(), [a = '', id] = app.path, o = useGet('overview', 20000), tabs = [['', 'Exams', 'view'], ['scan', 'Scan', 'scan'], ['review', 'Check', 'review'], ['reports', 'Reports', 'view']] as const, uuid = !!id && /^[0-9a-f-]{36}$/.test(id);
  return <><div className="x-seg no-print" style={{ marginBottom: 20 }} role="navigation" aria-label="MathScan">{tabs.filter((t) => app.may(t[2])).map(([p, label]) => <a key={p} href={`${app.base}${p && `/${p}`}`} aria-current={p === (a === 'exams' ? '' : a === 'sheets' ? 'scan' : a)} onClick={(e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); app.go(p); }}>{label}{p === 'review' && o.data?.to_check > 0 ? ` ${o.data.to_check}` : ''}</a>)}</div>
    {a === 'exams' && uuid ? <Exam key={id} id={id} /> : a === 'sheets' && uuid ? <SheetView key={id} id={id} /> : a === 'scan' ? <Scan /> : a === 'review' ? <Review /> : a === 'reports' ? <Reports /> : <Exams />}</>;
}

