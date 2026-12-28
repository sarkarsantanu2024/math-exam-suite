'use client';
import { toast, toastError, useBusy } from '@nexvora/ui';
import type { Result } from './actions';
/** Calls a server action, shows its error or a success message, and returns the data on success. */
export function useAct() {
  const [busy, run] = useBusy();
  const act = async <T,>(p: () => Promise<Result<T>>, done?: string | ((d: T) => string)): Promise<{ data: T } | null> => (await run(async () => { const r = await p(); if (!r.ok) { toastError(r.error); return null; } if (done) toast(typeof done === 'string' ? done : done(r.data)); return { data: r.data }; })) ?? null;
  return [busy, act] as const;
}
