import { z } from 'zod';
import { AppError, audit, db, need, Prisma, type Ctx, type Tx } from './db';
import { checkBands, ordinal, positionFor, type Band } from './grades';
import { ADMINS, notify } from './notify';

const Marks = z.coerce.number('Enter the marks').min(0, 'Marks cannot be negative').max(10000).multipleOf(0.01, 'Use at most two decimals');
const Place = z.union([z.literal('').transform(() => undefined), z.coerce.number('Enter the position as a number').int().min(1, 'The position starts at 1').max(9999)]);
const Reason = z.string().trim().min(3, 'Write a short reason').max(200);
const tooHigh = (e: any): never => { const m = /Marks [\d.]+ are above the maximum [\d.]+ for level [^\n"\\`]+/.exec(String(e?.message) + JSON.stringify(e?.meta ?? '')); if (m) throw new AppError(m[0]); throw e; };
export const recompute = async (tx: Tx, championship: string, level: string | null, force = false) => (await tx.$queryRaw<{ n: number }[]>`select recompute_positions(${championship}::uuid, ${level}::uuid, ${force}) as n`)[0]!.n;

/** A position given by a person. When ranking comes to the same one, it simply stays automatic. */
async function place(tx: Tx, result: string, position: number, reason: string) { const r = await tx.results.findUniqueOrThrow({ where: { id: result } }); if (r.position_source === 'manual' || r.position !== position) await tx.results.update({ where: { id: result }, data: { position, position_source: 'manual', override_reason: reason } }); }
/** The single way marks get in: typed, imported, or sent by a plugged module. Positions follow at once. */
export async function writeMarks(tx: Tx, ctx: Ctx, registrationId: string, marks: number, source: 'manual' | 'import' | 'external', externalRef: string | null = null) {
  const g = await tx.registrations.findFirst({ where: { id: registrationId, deleted_at: null } }); if (!g) throw new AppError('Student was not found, or is outside your shifts.', 404);
  const data = { marks, original_marks: marks, adjust_reason: null, source, external_ref: externalRef, deleted_at: null };
  const r = await tx.results.upsert({ where: { registration_id: registrationId }, update: data, create: { ...data, org_id: ctx.org.id, championship_id: g.championship_id, registration_id: registrationId } });
  return { result: r, level: g.level_id, championship: g.championship_id };
}
export async function enterMarks(ctx: Ctx, input: unknown) { need(ctx, 'marks.enter');
  const d = z.object({ registration_id: z.uuid(), marks: Marks, /** given by hand, for results decided elsewhere */ position: Place.optional() }).parse(input); if (d.position) need(ctx, 'position.override');
  return db(ctx, async (tx) => { const before = await tx.results.findUnique({ where: { registration_id: d.registration_id } }); const w = await writeMarks(tx, ctx, d.registration_id, d.marks, 'manual'); await recompute(tx, w.championship, w.level); if (d.position) await place(tx, w.result.id, d.position, 'Entered with the marks'); await audit(tx, ctx, 'marks.entered', 'result', w.result.id, { from: before && !before.deleted_at ? Number(before.marks) : null, to: d.marks, ...(d.position && { position: d.position }) }); const r = await tx.results.findUniqueOrThrow({ where: { id: w.result.id } }); return { position: r.position }; }).catch(tooHigh); }
export const removeMarks = (ctx: Ctx, registrationId: string) => { need(ctx, 'marks.enter'); return db(ctx, async (tx) => {
  const r = await tx.results.findUniqueOrThrow({ where: { registration_id: registrationId }, include: { registration: true } }); if (r.published_at) throw new AppError('This result is published. Unpublish it first.');
  await tx.results.update({ where: { id: r.id }, data: { deleted_at: new Date(), position: null, position_source: 'computed', override_reason: null } }); await recompute(tx, r.championship_id, r.registration.level_id); await audit(tx, ctx, 'marks.removed', 'result', r.id, { marks: Number(r.marks) }); }); };

// ---- marks adjustment: the original is always kept ----
export async function adjustMarks(ctx: Ctx, input: unknown) { need(ctx, 'marks.adjust');
  const d = z.object({ registration_id: z.uuid(), marks: Marks, reason: Reason }).parse(input);
  await db(ctx, async (tx) => { const r = await tx.results.findUniqueOrThrow({ where: { registration_id: d.registration_id }, include: { registration: { include: { student: true } } } }); if (r.deleted_at) throw new AppError('This student has no marks yet.');
    await tx.results.update({ where: { id: r.id }, data: { marks: d.marks, adjust_reason: d.reason } }); await recompute(tx, r.championship_id, r.registration.level_id);
    await audit(tx, ctx, 'marks.adjusted', 'result', r.id, { roll: r.registration.roll_no, from: Number(r.marks), to: d.marks, original: Number(r.original_marks), reason: d.reason });
    await notify(tx, ctx, { to: ADMINS, kind: 'marks', title: 'Marks adjusted', body: `${ctx.userName} changed ${r.registration.student.name} (${r.registration.roll_no}) from ${r.marks} to ${d.marks}: ${d.reason}`, href: '/marks', key: 'marks.adjusted' }); }).catch(tooHigh); }
/** Grace marks for a level or shift. Starts from the original marks, so running it twice does not add twice. */
export async function bulkAdjust(ctx: Ctx, input: unknown, commit: boolean) { need(ctx, 'marks.adjust');
  const d = z.object({ championship: z.uuid(), level: z.uuid('Choose a level'), shift: z.union([z.uuid(), z.literal('')]).optional().transform((v) => v || null), delta: z.coerce.number().min(-1000).max(1000).refine((n) => n !== 0, 'Enter the marks to add or take away'), reason: Reason }).parse(input);
  return db(ctx, async (tx) => {
    const cond = Prisma.sql`where s.registration_id = g.id and l.id = g.level_id and s.deleted_at is null and g.deleted_at is null and g.level_id = ${d.level}::uuid and g.championship_id = ${d.championship}::uuid and (${d.shift}::uuid is null or g.shift_id = ${d.shift}::uuid)`;
    const [p] = await tx.$queryRaw<{ n: number; capped: number }[]>`select count(*)::int as n, count(*) filter (where s.original_marks + ${d.delta} > l.max_marks or s.original_marks + ${d.delta} < 0)::int as capped from results s, registrations g, levels l ${cond}`;
    if (!commit) return { ...p!, done: false }; if (!p!.n) throw new AppError('No marks have been entered for this selection.');
    await tx.$executeRaw`update results s set marks = least(l.max_marks, greatest(0, s.original_marks + ${d.delta}::numeric)), adjust_reason = ${d.reason}, updated_at = now() from registrations g, levels l ${cond}`; await recompute(tx, d.championship, d.level);
    await audit(tx, ctx, 'marks.adjusted_in_bulk', 'level', d.level, { ...d, students: p!.n });
    await notify(tx, ctx, { to: ADMINS, kind: 'marks', title: 'Marks adjusted', body: `${ctx.userName} applied ${d.delta > 0 ? '+' : ''}${d.delta} marks to ${p!.n} students: ${d.reason}`, href: '/marks', key: 'marks.adjusted' }); return { ...p!, done: true };
  }, 60_000); }
export const revertAdjust = (ctx: Ctx, championship: string, level: string, registrationId: string | null) => { need(ctx, 'marks.adjust'); return db(ctx, async (tx) => {
  const n = await tx.$executeRaw`update results s set marks = s.original_marks, adjust_reason = null, updated_at = now() from registrations g where g.id = s.registration_id and s.deleted_at is null and s.adjust_reason is not null and g.championship_id = ${championship}::uuid and g.level_id = ${level}::uuid and (${registrationId}::uuid is null or g.id = ${registrationId}::uuid)`;
  await recompute(tx, championship, level); await audit(tx, ctx, 'marks.adjustment_removed', 'level', level, { students: n, registrationId }); return n; }); };

// ---- grade tables ----
export type GradeSet = { /** marks: positions go by highest marks, and the table only grades class copies */ rank_by: string; shift_id: string | null; levels: { id: string; code: string; max: number }[]; bands: Band[] };
/** Levels with an identical table are shown as one card, like the printed "LEVEL 4 & LEVEL 5" sheet. */
export const gradeSets = (ctx: Ctx, championship: string): Promise<GradeSet[]> => db(ctx, async (tx) => {
  const rows = await tx.grade_bands.findMany({ where: { championship_id: championship }, include: { level: true }, orderBy: [{ level: { sort_order: 'asc' } }, { position: 'asc' }] });
  const per = Map.groupBy(rows, (r) => `${r.level_id}|${r.shift_id ?? ''}`), out = new Map<string, GradeSet>();
  for (const list of per.values()) { const bands = list.map((b) => ({ position: b.position, min: Number(b.min_marks), max: Number(b.max_marks) })), f = list[0]!, key = JSON.stringify([f.shift_id, Number(f.level.max_marks), f.level.rank_by, bands]); const s = out.get(key) ?? { rank_by: f.level.rank_by, shift_id: f.shift_id, levels: [], bands }; s.levels.push({ id: f.level.id, code: f.level.code, max: Number(f.level.max_marks) }); out.set(key, s); }
  return [...out.values()];
});
const GradeIn = z.object({ championship: z.uuid(), levels: z.array(z.uuid()).min(1, 'Choose at least one level'), shift: z.uuid().nullable(), bands: z.array(z.object({ position: z.number().int().min(1).max(99), min: z.number(), max: z.number() })) });
export type GradePreview = { counts: Record<string, number>; none: number; total: number; manual: number };
/** How many students each position would get, before anything is saved. */
export async function previewGrades(ctx: Ctx, input: unknown): Promise<GradePreview> { const d = GradeIn.partial({ bands: true }).parse(input), bands = d.bands ?? [];
  return db(ctx, async (tx) => { const rows = await tx.$queryRaw<{ marks: number; n: number; manual: number }[]>`select s.marks::float as marks, count(*)::int as n, count(*) filter (where s.position_source = 'manual')::int as manual from results s join registrations g on g.id = s.registration_id where s.deleted_at is null and g.deleted_at is null and g.level_id = any(${d.levels}::uuid[]) and (${d.shift}::uuid is null or g.shift_id = ${d.shift}::uuid) group by s.marks`;
    const out: GradePreview = { counts: {}, none: 0, total: 0, manual: 0 }; for (const r of rows) { const p = positionFor(r.marks, bands); out.total += r.n; out.manual += r.manual; if (p) out.counts[p] = (out.counts[p] ?? 0) + r.n; else out.none += r.n; } return out; }); }
export async function saveGrades(ctx: Ctx, input: unknown) { need(ctx, 'grades.manage'); const d = GradeIn.parse(input);
  return db(ctx, async (tx) => {
    const levels = await tx.levels.findMany({ where: { id: { in: d.levels }, championship_id: d.championship } }); if (levels.length !== new Set(d.levels).size) throw new AppError('A level was not found in this championship.');
    for (const l of levels) { const c = checkBands(d.bands, Number(l.max_marks)); if (c.errors.length) throw new AppError(`${l.code}: ${c.errors.join(' ')}`); }
    await tx.grade_bands.deleteMany({ where: { level_id: { in: d.levels }, shift_id: d.shift } });
    await tx.grade_bands.createMany({ data: levels.flatMap((l) => d.bands.map((b) => ({ org_id: ctx.org.id, championship_id: d.championship, level_id: l.id, shift_id: d.shift, position: b.position, min_marks: b.min, max_marks: b.max }))) });
    let changed = 0; for (const l of levels) changed += await recompute(tx, d.championship, l.id);
    const names = levels.map((l) => l.code).join(', '); await audit(tx, ctx, 'grades.saved', 'championship', d.championship, { levels: names, shift: d.shift, bands: d.bands, changed });
    await notify(tx, ctx, { to: [...ADMINS, 'examiner'], kind: 'grades', title: `Grade table changed: ${names}`, body: `${ctx.userName} set ${d.bands.map((b) => `${ordinal(b.position)} ${b.min}-${b.max}`).join(', ')}. ${changed} positions changed.`, href: '/grades' }); return { changed };
  }, 60_000); }
export const removeGrades = (ctx: Ctx, championship: string, levels: string[], shift: string | null) => { need(ctx, 'grades.manage'); need(ctx, 'setup.manage'); return db(ctx, async (tx) => { await tx.grade_bands.deleteMany({ where: { championship_id: championship, level_id: { in: levels }, shift_id: shift } }); for (const l of levels) await recompute(tx, championship, l); await audit(tx, ctx, 'grades.removed', 'championship', championship, { levels, shift }); }); };
/** How a level finds its positions: by its grade table, or by highest marks. The table is kept either way. */
export const setRankBy = (ctx: Ctx, championship: string, levels: string[], by: 'table' | 'marks') => { need(ctx, 'ranking.run'); need(ctx, 'setup.manage'); const rank_by = z.enum(['table', 'marks']).parse(by); return db(ctx, async (tx) => { await tx.levels.updateMany({ where: { id: { in: levels }, championship_id: championship }, data: { rank_by } }); let n = 0; for (const l of levels) n += await recompute(tx, championship, l); await audit(tx, ctx, 'ranking.rule', 'championship', championship, { levels, rank_by, changed: n }); return n; }, 60_000); };
export const setRankingRule = (ctx: Ctx, championship: string, input: unknown) => { need(ctx, 'ranking.run'); need(ctx, 'setup.manage'); const rule = z.object({ type: z.enum(['strict', 'dense']), scope: z.enum(['championship', 'shift']) }).parse(input); return db(ctx, async (tx) => { await tx.championships.update({ where: { id: championship }, data: { ranking_rule: rule } }); const n = await recompute(tx, championship, null); await audit(tx, ctx, 'ranking.rule', 'championship', championship, { ...rule, changed: n }); return n; }, 60_000); };

// ---- positions and publishing ----
export async function overridePosition(ctx: Ctx, input: unknown) { need(ctx, 'position.override'); const d = z.object({ registration_id: z.uuid(), position: z.coerce.number().int().min(1).max(9999), reason: Reason }).parse(input);
  await db(ctx, async (tx) => { const r = await tx.results.findUniqueOrThrow({ where: { registration_id: d.registration_id }, include: { registration: true } }); if (r.deleted_at) throw new AppError('This student has no marks yet.'); await tx.results.update({ where: { id: r.id }, data: { position: d.position, position_source: 'manual', override_reason: d.reason } }); await audit(tx, ctx, 'position.overridden', 'result', r.id, { roll: r.registration.roll_no, from: r.position, to: d.position, reason: d.reason });
    await notify(tx, ctx, { to: ADMINS, kind: 'marks', title: 'Position set by hand', body: `${ctx.userName} set ${r.registration.roll_no} to ${ordinal(d.position)}: ${d.reason}`, href: '/results', key: 'position.override' }); }); }
export const clearOverride = (ctx: Ctx, registrationId: string) => { need(ctx, 'position.override'); return db(ctx, async (tx) => { const r = await tx.results.update({ where: { registration_id: registrationId }, data: { position_source: 'computed', override_reason: null }, include: { registration: true } }); await recompute(tx, r.championship_id, r.registration.level_id); await audit(tx, ctx, 'position.override_removed', 'result', r.id); }); };
export const publishState = (ctx: Ctx, championship: string) => db(ctx, (tx) => tx.$queryRaw<{ level_id: string; shift_id: string; level: string; shift: string; registered: number; marked: number; published: number; manual: number; no_position: number }[]>`select l.id as level_id, h.id as shift_id, l.code as level, h.name as shift, count(*)::int as registered, count(s.id)::int as marked, count(s.published_at)::int as published, count(*) filter (where s.position_source = 'manual')::int as manual, count(*) filter (where s.id is not null and s.position is null)::int as no_position from registrations g join levels l on l.id = g.level_id join shifts h on h.id = g.shift_id left join results s on s.registration_id = g.id and s.deleted_at is null where g.championship_id = ${championship}::uuid and g.deleted_at is null group by l.id, h.id order by l.sort_order, h.sort_order`);
export async function publish(ctx: Ctx, input: unknown, on: boolean) { need(ctx, 'results.publish');
  const d = z.object({ championship: z.uuid(), level: z.uuid().nullable(), shift: z.uuid().nullable() }).parse(input);
  return db(ctx, async (tx) => {
    const rows = await tx.$queryRaw<{ centre_id: string }[]>`update results s set published_at = ${on ? Prisma.sql`coalesce(s.published_at, now())` : Prisma.sql`null`}, updated_at = now() from registrations g where g.id = s.registration_id and s.deleted_at is null and g.deleted_at is null and s.championship_id = ${d.championship}::uuid and (${d.level}::uuid is null or g.level_id = ${d.level}::uuid) and (${d.shift}::uuid is null or g.shift_id = ${d.shift}::uuid) and (s.published_at is null) = ${on} returning g.centre_id`;
    if (!rows.length) return 0; const h = await tx.championships.findUniqueOrThrow({ where: { id: d.championship } }), centres = [...new Set(rows.map((r) => r.centre_id))];
    await audit(tx, ctx, on ? 'results.published' : 'results.unpublished', 'championship', d.championship, { ...d, count: rows.length });
    await notify(tx, ctx, { to: [...ADMINS, 'zone_coordinator', 'centre_admin'], centres, kind: 'results', title: on ? 'Results published' : 'Results taken back', body: on ? `${h.name}: results for your students are ready.` : `${h.name}: some results are hidden while they are checked again.`, href: '/results', key: `publish:${on}:${d.championship}`, email: on });
    return rows.length;
  }, 60_000); }
