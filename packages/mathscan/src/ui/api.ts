'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Permission } from '../types';
export type App = { api: string; base: string; path: string[]; camera: boolean; go: (to: string) => void; may: (p: Permission) => boolean };
export const AppCtx = createContext<App>(null as never);
export const useApp = () => useContext(AppCtx);
export async function call<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData, r = await fetch(url, { method, headers: body && !form ? { 'content-type': 'application/json' } : undefined, body: form ? body : body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => null); if (!r.ok) throw Object.assign(new Error(d?.error?.message ?? (r.status === 413 ? 'This file is too large for the server. Split the PDF, or send photos.' : 'Something went wrong. Please try again.')), { status: r.status, code: d?.error?.code }); return d as T;
}
/** Loads a resource, keeps the last data while reloading, and ignores answers that arrive late. */
export function useGet<T = any>(path: string | null, every = 0) {
  const { api } = useApp(), [data, set] = useState<T | null>(null), [error, setError] = useState<string | null>(null), seq = useRef(0);
  const load = useCallback(async () => { if (path === null) return; const n = ++seq.current; try { const d = await call<T>(`${api}/${path}`); if (n === seq.current) { set(d); setError(null); } } catch (e: any) { if (n === seq.current) setError(navigator.onLine ? e.message : 'You are offline.'); } }, [api, path]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!every) return; const t = setInterval(() => { if (!document.hidden) void load(); }, every); return () => clearInterval(t); }, [every, load]);
  return { data, error, load, set };
}
