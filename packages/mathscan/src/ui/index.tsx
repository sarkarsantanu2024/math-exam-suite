'use client';
import './styles.css';
import { ArrowLeft } from 'lucide-react';
import { useMemo } from 'react';
import type { Permission } from '../types';
import { AppCtx, useApp, type App } from './api';
import { Entry } from './entry';
import { Exam, Exams } from './exams';
import { Reports } from './reports';
import { Review } from './review';
import { Scan } from './scan';

/** All MathScan screens. The host gives the address of the API and of these screens, the part of the address after `base`, and a way to change it. */
export function MathScanApp({ api, base, path, go, camera = false, permissions }: { api: string; base: string; path: string[]; go: (href: string) => void; /** open the camera at once */ camera?: boolean; permissions: Permission[] }) {
  const key = path.join('/'), app = useMemo<App>(() => ({ api, base, path, camera, go: (to) => { go(`${base}${to ? `/${to}` : ''}`); scrollTo(0, 0); }, may: (p) => permissions.includes(p) }), [api, base, key, go, camera, permissions]); // eslint-disable-line
  return <AppCtx.Provider value={app}><Screens /></AppCtx.Provider>;
}
/** The scan report is the first page. Checking, one student, papers and reports open from it or from the host's own menu. */
function Screens() {
  const app = useApp(), [a = '', id] = app.path, uuid = !!id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  if (a === 'scan' || a === 'sheets') return uuid ? <Entry key={uuid} id={uuid} /> : <Scan />; if (a === 'exams' && uuid) return <Exam key={uuid} id={uuid} />;
  return <>{app.may('scan') && <button className="x-link x-row no-print" style={{ gap: 5, marginBottom: 10 }} onClick={() => app.go('scan')}><ArrowLeft size={16} />Scan report</button>}{a === 'review' ? <Review key={uuid} sheet={uuid} /> : a === 'reports' ? <Reports /> : <Exams />}</>;
}
