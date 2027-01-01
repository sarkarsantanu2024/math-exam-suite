import { createHash } from 'node:crypto';
import { AppError, audit, db, need, type Ctx } from './db';

const MAX = 150 * 1024, plain = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** The browser always sends a small JPEG. Anything else is refused. */
function isJpeg(b: Uint8Array) {
  if (b.length < 100 || b.length > MAX || b[0] !== 0xff || b[1] !== 0xd8 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return false;
  for (let at = 2; at + 9 < b.length && b[at] === 0xff;) { const m = b[at + 1]!, n = b[at + 2]! * 256 + b[at + 3]!; if (m === 0xc0 || m === 0xc2) { const h = b[at + 5]! * 256 + b[at + 6]!, w = b[at + 7]! * 256 + b[at + 8]!; return w > 0 && h > 0 && w <= 1024 && h <= 1024; } if (n < 2) return false; at += 2 + n; }
  return false;
}
/** Photos by roll number; dashes, spaces and small letters do not matter. Rolls that are not in the championship come back. */
export async function savePhotos(ctx: Ctx, championship: string, list: { roll: string; data: Uint8Array }[]) { need(ctx, 'students.edit');
  if (!list.length || list.length > 50) throw new AppError('Send 1 to 50 photos at a time.'); if (list.some((p) => !isJpeg(p.data))) throw new AppError('This picture could not be used. Try a JPG or PNG file.');
  return db(ctx, async (tx) => { const by = new Map<string, Set<string>>(), exact = new Map<string, string>(); for (const g of await tx.registrations.findMany({ where: { championship_id: championship, deleted_at: null }, select: { roll_no: true, student_id: true } })) { exact.set(g.roll_no.toUpperCase(), g.student_id); const k = plain(g.roll_no); by.set(k, (by.get(k) ?? new Set()).add(g.student_id)); }
    const unknown: string[] = []; let saved = 0;
    for (const p of list) { const near = by.get(plain(p.roll)), student_id = exact.get(p.roll.trim().toUpperCase()) ?? (near?.size === 1 ? [...near][0] : undefined); if (!student_id) { unknown.push(p.roll); continue; }
      const data = new Uint8Array(p.data), photo = createHash('sha256').update(data).digest('hex').slice(0, 12); await tx.student_photos.upsert({ where: { student_id }, create: { student_id, org_id: ctx.org.id, data }, update: { data } }); await tx.students.update({ where: { id: student_id }, data: { photo } }); saved++; }
    if (saved) await audit(tx, ctx, 'student.photos', 'championship', championship, { saved }); return { saved, unknown }; }, 60_000); }
export const removePhoto = async (ctx: Ctx, student: string) => { need(ctx, 'students.edit'); await db(ctx, async (tx) => { await tx.student_photos.deleteMany({ where: { student_id: student } }); await tx.students.update({ where: { id: student }, data: { photo: null } }); await audit(tx, ctx, 'student.photo_removed', 'student', student); }); };
export const studentPhoto = async (ctx: Ctx, student: string) => { need(ctx, 'students.view'); return (await db(ctx, (tx) => tx.student_photos.findUnique({ where: { student_id: student } })))?.data ?? null; };
