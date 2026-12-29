import { z } from 'zod';
import { AppError, audit, db, need, Prisma, type Ctx, type Tx } from './db';
import { ADMINS, notify } from './notify';
import { isCentre } from './permissions';

export type Filters = { championship: string; q?: string; zone?: string; shift?: string; level?: string; centre?: string; status?: string; /** '1', '2' ... or 'none' for marked students outside every grade range */ position?: string };
/** Shared WHERE for every student list and report, so screens and exports always agree. Aliases: g, t, c. */
export const where = (f: Filters) => Prisma.sql`g.championship_id = ${f.championship}::uuid and g.deleted_at is null
  and (${f.shift || null}::uuid is null or g.shift_id = ${f.shift || null}::uuid) and (${f.level || null}::uuid is null or g.level_id = ${f.level || null}::uuid)
  and (${f.centre || null}::uuid is null or g.centre_id = ${f.centre || null}::uuid) and (${f.zone || null}::uuid is null or c.zone_id = ${f.zone || null}::uuid)
  and (${f.status || null}::text is null or g.status = ${f.status || null}) and (${f.position || null}::text is null or case when ${f.position || null}::text = 'none' then s.id is not null and s.position is null else s.position::text = ${f.position || null}::text end) and (${f.q || null}::text is null or t.name ilike '%' || ${f.q || null} || '%' or g.roll_no ilike '%' || ${f.q || null} || '%')`;
export const FROM = Prisma.sql`registrations g join students t on t.id = g.student_id join centres c on c.id = g.centre_id join zones z on z.id = c.zone_id join levels l on l.id = g.level_id join shifts h on h.id = g.shift_id left join results s on s.registration_id = g.id and s.deleted_at is null`;

export type StudentRow = { id: string; student_id: string; roll_no: string; name: string; dob: string | null; guardian_name: string | null; guardian_phone: string | null; consent: boolean; status: string; centre_id: string; centre_code: string; centre: string; zone: string; level_id: string; level: string; shift_id: string; shift: string; result_id: string | null; marks: number | null; original_marks: number | null; adjust_reason: string | null; max_marks: number; position: number | null; position_source: string | null; override_reason: string | null; source: string | null; published: boolean };
export const COLS = Prisma.sql`g.id, t.id as student_id, g.roll_no, t.name, to_char(t.dob, 'YYYY-MM-DD') as dob, t.guardian_name, t.guardian_phone, t.consent_at is not null as consent, g.status, c.id as centre_id, c.code as centre_code, c.name as centre, z.name as zone, l.id as level_id, l.code as level, h.id as shift_id, h.name as shift,
  s.id as result_id, s.marks::float, s.original_marks::float, s.adjust_reason, l.max_marks::float, s.position, s.position_source, s.override_reason, s.source, s.published_at is not null as published`;
export async function listStudents(ctx: Ctx, f: Filters, page = 1, size = 50, order: 'roll' | 'marks' = 'roll') { need(ctx, 'students.view');
  return db(ctx, async (tx) => ({ total: (await tx.$queryRaw<{ n: number }[]>`select count(*)::int as n from ${FROM} where ${where(f)}`)[0]!.n,
    rows: await tx.$queryRaw<StudentRow[]>`select ${COLS} from ${FROM} where ${where(f)} order by ${order === 'marks' ? Prisma.sql`l.sort_order, s.position nulls last, s.marks desc nulls last, g.roll_no` : Prisma.sql`g.roll_no`} limit ${size} offset ${(page - 1) * size}` })); }

/** How far the marks are and how many students hold each position, for the filter on screen. */
export const resultSummary = (ctx: Ctx, f: Filters) => { need(ctx, 'results.view'); const all = where({ ...f, position: undefined }); return db(ctx, async (tx) => ({
  ...(await tx.$queryRaw<{ registered: number; marked: number; published: number; none: number; low: number | null; high: number | null; average: number | null }[]>`select count(*)::int as registered, count(s.id)::int as marked, count(s.published_at)::int as published, count(*) filter (where s.id is not null and s.position is null)::int as none, min(s.marks)::float as low, max(s.marks)::float as high, round(avg(s.marks), 1)::float as average from ${FROM} where ${all}`)[0]!,
  positions: await tx.$queryRaw<{ position: number; n: number }[]>`select s.position, count(*)::int as n from ${FROM} where ${all} and s.position is not null group by 1 order by 1` })); };
export type ResultSummary = Awaited<ReturnType<typeof resultSummary>>;

const StudentIn = z.object({ name: z.string().trim().min(2, 'Enter the name').max(100), roll_no: z.string().trim().max(20).optional(), dob: z.union([z.iso.date(), z.literal('')]).optional().transform((v) => (v ? new Date(v) : null)), guardian_name: z.string().trim().max(100).optional().transform((v) => v || null), guardian_phone: z.string().trim().max(20).optional().transform((v) => v || null), consent: z.coerce.boolean().default(false), centre_id: z.uuid('Choose a centre'), level_id: z.uuid('Choose a level'), shift_id: z.uuid('Choose a shift') });

export const formatRoll = (pattern: string, n: number) => pattern.replace(/\{n(?::(\d))?\}/, (_, w) => String(n).padStart(Number(w ?? 1), '0'));
async function nextRolls(tx: Tx, ctx: Ctx, championship: string, count: number, taken: Set<string> = new Set()) {
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${'roll' + championship}))`;
  const [pre = '', post = ''] = ctx.org.roll_pattern.split(/\{n(?::\d)?\}/);
  // SECURITY: a centre admin cannot see other centres' numbers, so the highest number comes from a definer function
  let n = (await tx.$queryRaw<{ n: number }[]>`select last_roll_number(${championship}::uuid, ${pre}, ${post}) as n`)[0]!.n; const out: string[] = [];
  while (out.length < count) { const r = formatRoll(ctx.org.roll_pattern, ++n); if (!taken.has(r.toUpperCase())) out.push(r); }
  return out;
}
const rollTaken = (roll?: string) => (e: any): never => { if (e?.code === 'P2002' || /registrations_roll_live|duplicate key/i.test(String(e?.message))) throw new AppError(`Roll number ${roll ?? ''} is already used in this championship.`); throw e; };

export async function addStudent(ctx: Ctx, championship: string, input: unknown) { need(ctx, 'students.edit'); const d = StudentIn.parse(input);
  if (isCentre(ctx.role)) d.centre_id = ctx.centreId!;
  return db(ctx, async (tx) => {
    const roll = d.roll_no || (await nextRolls(tx, ctx, championship, 1))[0]!;
    const t = await tx.students.create({ data: { org_id: ctx.org.id, home_centre_id: d.centre_id, name: d.name, dob: d.dob, guardian_name: d.guardian_name, guardian_phone: d.guardian_phone, consent_at: d.consent ? new Date() : null } });
    const g = await tx.registrations.create({ data: { org_id: ctx.org.id, championship_id: championship, student_id: t.id, centre_id: d.centre_id, level_id: d.level_id, shift_id: d.shift_id, roll_no: roll, status: isCentre(ctx.role) ? 'pending' : 'approved' } });
    await audit(tx, ctx, 'student.added', 'registration', g.id, { roll });
    if (g.status === 'pending') await notify(tx, ctx, { to: [...ADMINS, 'zone_coordinator'], centres: [d.centre_id], kind: 'registration', title: 'Registrations waiting for approval', body: `${d.name} (${roll}) was registered by ${ctx.userName}.`, href: '/students?status=pending', key: `pending:${d.centre_id}` });
    return { id: g.id, roll };
  }).catch(rollTaken(d.roll_no)); }
export async function updateStudent(ctx: Ctx, id: string, input: unknown) { need(ctx, 'students.edit'); const d = StudentIn.parse(input);
  await db(ctx, async (tx) => {
    const g = await tx.registrations.findUniqueOrThrow({ where: { id }, include: { result: true, student: true } });
    if (isCentre(ctx.role)) { d.centre_id = g.centre_id; if (g.status === 'approved' && (g.level_id !== d.level_id || g.shift_id !== d.shift_id || (d.roll_no && d.roll_no !== g.roll_no))) throw new AppError('This registration is approved. Ask the head office to change level, shift or roll number.'); }
    if (g.result && !g.result.deleted_at && g.level_id !== d.level_id) { const l = await tx.levels.findUniqueOrThrow({ where: { id: d.level_id } }); if (Number(g.result.marks) > Number(l.max_marks)) throw new AppError(`The marks (${g.result.marks}) are above the maximum for ${l.code}.`); }
    await tx.students.update({ where: { id: g.student_id }, data: { name: d.name, dob: d.dob, guardian_name: d.guardian_name, guardian_phone: d.guardian_phone, home_centre_id: d.centre_id, consent_at: d.consent ? (g.student.consent_at ?? new Date()) : null } });
    await tx.registrations.update({ where: { id }, data: { centre_id: d.centre_id, level_id: d.level_id, shift_id: d.shift_id, ...(d.roll_no ? { roll_no: d.roll_no } : {}) } });
    await audit(tx, ctx, 'student.updated', 'registration', id, { level: [g.level_id, d.level_id], centre: [g.centre_id, d.centre_id], shift: [g.shift_id, d.shift_id] });
    if (g.result && !isCentre(ctx.role)) for (const l of new Set([g.level_id, d.level_id])) await tx.$executeRaw`select recompute_positions(${g.championship_id}::uuid, ${l}::uuid)`;
  }).catch(rollTaken(d.roll_no)); }
export const setStatus = (ctx: Ctx, ids: string[], status: 'approved' | 'pending') => { need(ctx, 'students.approve'); return db(ctx, async (tx) => { const r = await tx.registrations.updateMany({ where: { id: { in: ids } }, data: { status } }); await audit(tx, ctx, `registration.${status}`, 'registration', ids.length === 1 ? ids[0]! : null, { count: r.count });
  const cs = await tx.registrations.findMany({ where: { id: { in: ids } }, select: { centre_id: true }, distinct: ['centre_id'] });
  if (cs.length) await notify(tx, ctx, { to: ['centre_admin'], centres: cs.map((c) => c.centre_id), kind: 'registration', title: status === 'approved' ? 'Registrations approved' : 'Registrations sent back', body: status === 'approved' ? 'Admit cards can be printed now.' : 'Some registrations need another look.', href: '/students', key: `status:${status}` });
  return r.count; }); };
export const archiveStudent = (ctx: Ctx, id: string) => { need(ctx, 'students.edit'); return db(ctx, async (tx) => {
  const g = await tx.registrations.findUniqueOrThrow({ where: { id }, include: { result: true } });
  if (isCentre(ctx.role) && g.status === 'approved') throw new AppError('This registration is approved. Ask the head office to remove it.');
  if (g.result?.published_at && !g.result.deleted_at) throw new AppError('This student has a published result. Unpublish it first.');
  await tx.registrations.update({ where: { id }, data: { deleted_at: new Date(), status: 'archived' } }); await audit(tx, ctx, 'student.archived', 'registration', id);
  if (g.result && !isCentre(ctx.role)) await tx.$executeRaw`select recompute_positions(${g.championship_id}::uuid, ${g.level_id}::uuid)`; }); };
export { nextRolls };
