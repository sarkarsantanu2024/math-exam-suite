import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Ctx, Tx } from './db';

const key = (userId: string) => { const s = process.env.AUTH_SECRET; if (!s) throw new Error('AUTH_SECRET is not set'); return Buffer.from(hkdfSync('sha256', s, 'centre-pin', userId, 32)); };
export function sealPin(userId: string, pin: string) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(userId), iv), d = Buffer.concat([c.update(pin, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); }
/** Null when it cannot be opened, for example after AUTH_SECRET was changed. */
export function openPin(userId: string, data: string | null) { if (!data) return null; try { const b = Buffer.from(data, 'base64'), d = createDecipheriv('aes-256-gcm', key(userId), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return null; } }
/** Logins whose PIN the organiser can see and print again. */
export const keepsPin = (role: string) => role === 'centre_admin' || role === 'centre_staff' || role === 'examiner';
/** Keeps the PIN of a centre or examiner login so that the organiser can look it up again. PINs of organisers and coordinators are never kept here; the portal only leaves a sealed copy in the browser they signed in with. */
export const keepPin = (tx: Tx, ctx: Ctx, userId: string, role: string, pin: string) => keepsPin(role) ? tx.$executeRaw`insert into centre_pins (user_id, org_id, data) values (${userId}, ${ctx.org.id}::uuid, ${sealPin(userId, pin)}) on conflict (user_id) do update set data = excluded.data, updated_at = now()` : null;
export const dropPin = (tx: Tx, userId: string) => tx.$executeRaw`delete from centre_pins where user_id = ${userId}`;
