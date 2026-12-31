import { z } from 'zod';
import { AppError, audit, db, need, type Ctx, type Tx } from './db';

/** Where and when a championship takes place. Admit cards and the centres' own screen show the same details. */
export type ShiftDay = { shift_id: string; name: string; held_on: string | null; report_at: string | null; starts_at: string | null; ends_at: string | null; /** in words, or null while nothing is set */ text: string | null };
export type Hall = { id: string; name: string; place: string | null; shift_id: string | null; level_ids: string[] };
export type ExamDay = { shifts: ShiftDay[]; halls: Hall[] };
const clock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`; };
/** "Sun 11 Jan, 10 am to 11 am, report by 9:30 am" */
export function shiftText(s: { held_on: string | null; report_at: string | null; starts_at: string | null; ends_at: string | null }): string | null {
  const day = s.held_on && new Date(s.held_on).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return [day, s.starts_at && `${clock(s.starts_at)}${s.ends_at ? ` to ${clock(s.ends_at)}` : ''}`, s.report_at && `report by ${clock(s.report_at)}`].filter(Boolean).join(', ') || null;
}
export async function readExamDay(tx: Tx, championship: string): Promise<ExamDay> {
  const [all, own, halls] = [await tx.shifts.findMany({ orderBy: { sort_order: 'asc' } }), await tx.championship_shifts.findMany({ where: { championship_id: championship } }), await tx.halls.findMany({ where: { championship_id: championship }, orderBy: { created_at: 'asc' } })], by = new Map(own.map((s) => [s.shift_id, s]));
  return { shifts: all.map((s) => { const o = by.get(s.id), d = { held_on: o?.held_on?.toISOString().slice(0, 10) ?? null, report_at: o?.report_at ?? null, starts_at: o?.starts_at ?? null, ends_at: o?.ends_at ?? null }; return { shift_id: s.id, name: s.name, ...d, text: shiftText(d) ?? s.timing }; }), halls: halls.map(({ id, name, place, shift_id, level_ids }) => ({ id, name, place, shift_id, level_ids })) };
}
export const examDay = (ctx: Ctx, championship: string) => db(ctx, (tx) => readExamDay(tx, championship));
/** The hall for this level and shift. One named for both wins over a general one. */
export const hallFor = (halls: Hall[], level: string, shift: string) => halls.filter((h) => (!h.shift_id || h.shift_id === shift) && (!h.level_ids.length || h.level_ids.includes(level))).sort((a, b) => Number(!!b.level_ids.length) - Number(!!a.level_ids.length) || Number(!!b.shift_id) - Number(!!a.shift_id))[0] ?? null;

const time = z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the time like 09:30'), z.literal('')]).optional().transform((v) => v || null);
const DayIn = z.object({ name: z.string().trim().min(1, 'Enter a name').max(40), held_on: z.union([z.iso.date(), z.literal('')]).optional().transform((v) => v || null), report_at: time, starts_at: time, ends_at: time })
  .refine((d) => !d.starts_at || !d.ends_at || d.ends_at > d.starts_at, 'The end must be later than the start').refine((d) => !d.starts_at || !d.report_at || d.report_at <= d.starts_at, 'Reporting time must be before the start');
/** The name is shared by all championships, day and times belong to this one. */
export const saveShiftDay = (ctx: Ctx, championship: string | null, id: string | null, input: unknown) => { need(ctx, 'setup.manage'); const { name, held_on, ...times } = DayIn.parse(input);
  return db(ctx, async (tx) => { const s = id ? await tx.shifts.update({ where: { id }, data: { name } }) : await tx.shifts.create({ data: { org_id: ctx.org.id, name, sort_order: ((await tx.shifts.aggregate({ _max: { sort_order: true } }))._max.sort_order ?? 0) + 1 } });
    if (championship) { const d = { ...times, held_on: held_on ? new Date(held_on) : null }; await tx.championship_shifts.upsert({ where: { championship_id_shift_id: { championship_id: championship, shift_id: s.id } }, create: { org_id: ctx.org.id, championship_id: championship, shift_id: s.id, ...d }, update: d }); }
    await audit(tx, ctx, 'shift.saved', 'shift', s.id, { name, held_on, ...times }); }).catch((e: any) => { if (e?.code === 'P2002' || /unique|duplicate key/i.test(String(e?.message))) throw new AppError(`Shift ${name} already exists.`); throw e; }); };

const HallIn = z.object({ name: z.string().trim().min(1, 'Enter the name of the hall').max(60), place: z.string().trim().max(120).optional().transform((v) => v || null), shift_id: z.union([z.uuid(), z.literal('')]).nullish().transform((v) => v || null), level_ids: z.array(z.uuid()).max(200).default([]) });
export const saveHall = (ctx: Ctx, championship: string, id: string | null, input: unknown) => { need(ctx, 'setup.manage'); const d = HallIn.parse(input);
  return db(ctx, async (tx) => { if (await tx.levels.count({ where: { championship_id: championship, id: { in: d.level_ids } } }) !== new Set(d.level_ids).size || (d.shift_id && !await tx.shifts.findUnique({ where: { id: d.shift_id } }))) throw new AppError('A level or shift was not found. Open the form again.');
    if (id) await tx.halls.update({ where: { id, championship_id: championship }, data: d }); else { await tx.championships.findUniqueOrThrow({ where: { id: championship } }); await tx.halls.create({ data: { ...d, org_id: ctx.org.id, championship_id: championship } }); } await audit(tx, ctx, 'hall.saved', 'championship', championship, { name: d.name }); }); };
export const removeHall = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, async (tx) => { const h = await tx.halls.delete({ where: { id } }); await audit(tx, ctx, 'hall.removed', 'championship', h.championship_id, { name: h.name }); }); };
