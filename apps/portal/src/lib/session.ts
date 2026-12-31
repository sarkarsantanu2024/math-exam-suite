import 'server-only';
import { auth, can, contextsFor, listChampionships, openPin, pool, superContext, waitingFor, type Action, type Ctx } from '@suite/core';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';

export const getUser = cache(async () => {
  const s = await auth.api.getSession({ headers: await headers() }); if (!s) return null;
  const { rows: [u] } = await pool.query('select super_admin, username, phone, contact_email from "user" where id = $1', [s.user.id]);
  return { id: s.user.id, name: s.user.name, token: s.session.token, super: !!u?.super_admin, username: u?.username as string | null, phone: u?.phone as string | null, email: u?.contact_email as string | null };
});
/** The PIN this person signed in with on this device, to fill it in on the account page. A sealed cookie that scripts cannot read; it is not kept in the database. */
export const myPin = async (userId: string) => openPin(userId, (await cookies()).get('pin')?.value ?? null);
/** Every company this person may open, and the one that is open now. */
export const getCtx = cache(async (): Promise<Ctx | null> => {
  const u = await getUser(); if (!u) return null; const chosen = (await cookies()).get('org')?.value;
  if (u.super) return chosen && /^[0-9a-f-]{36}$/.test(chosen) ? superContext(u, chosen) : null;
  const all = await contextsFor(u); return all.find((c) => c.org.id === chosen) ?? all[0] ?? null;
});
/** For pages: sends people to the right place when they cannot be here. */
export async function page(action?: Action) {
  const u = await getUser(); if (!u) redirect('/login'); const ctx = await getCtx();
  if (!ctx) redirect(u.super ? '/platform' : '/waiting'); if (action && !can(ctx.role, action)) redirect('/');
  const championships = await getChampionships(), id = (await cookies()).get('champ')?.value, champ = championships.find((c) => c.id === id) ?? championships.find((c) => c.status === 'active') ?? championships[0] ?? null;
  return { user: u, ctx, champ, championships };
}
export const getChampionships = cache(async () => { const ctx = await getCtx(); return ctx ? listChampionships(ctx) : []; });
export const clientIp = async () => { const h = await headers(); return (h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').pop()?.trim() ?? 'local').slice(0, 60); };
export { waitingFor };
