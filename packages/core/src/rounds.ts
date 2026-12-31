import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AppError, audit, db, need, type Ctx } from './db';
import { nextRolls } from './students';

export type BringPreview = { /** come along now */ ready: number; /** already registered in the new one */ already: number; /** their centre does not take part */ outside: number; /** the new one does not have their level */ noLevel: number; levels: { code: string; n: number }[]; /** roll numbers that are taken get a new one */ newRolls: number; done: boolean };
const BringIn = z.object({ to: z.uuid(), from: z.uuid('Choose where the students come from'), /** only these positions and better, for the next round. Empty: everyone */ top: z.union([z.literal('').transform(() => null), z.coerce.number().int().min(1).max(99)]).nullish().transform((v) => v ?? null) });
/** Students of an earlier championship go on to this one: everyone for a new year, or the winners for the next round. It stays one record per child. Safe to run again. */
export async function bringStudents(ctx: Ctx, input: unknown, commit: boolean): Promise<BringPreview> { need(ctx, 'students.edit'); const d = BringIn.parse(input); if (d.to === d.from) throw new AppError('Choose another championship.');
  return db(ctx, async (tx) => {
    const both = await tx.championships.findMany({ where: { id: { in: [d.to, d.from] }, deleted_at: null } }); if (both.length !== 2) throw new AppError('Championship was not found.', 404); if (both[0]!.demo !== both[1]!.demo) throw new AppError('Demo students cannot go into a real championship.');
    if (commit) await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${'roll' + d.to}))`;
    const rows = await tx.$queryRaw<{ student_id: string; centre_id: string; shift_id: string; roll_no: string; level_id: string | null; code: string; here: boolean; covered: boolean; taken: boolean }[]>`select g.student_id, g.centre_id, g.shift_id, g.roll_no, n.id as level_id, l.code, exists (select 1 from registrations x where x.championship_id = ${d.to}::uuid and x.student_id = g.student_id and x.deleted_at is null) as here, c.status = 'active' and cup_covers(h.zone_ids, h.centre_ids, g.centre_id) as covered, exists (select 1 from registrations x where x.championship_id = ${d.to}::uuid and x.deleted_at is null and upper(x.roll_no) = upper(g.roll_no)) as taken
      from registrations g join levels l on l.id = g.level_id join centres c on c.id = g.centre_id join championships h on h.id = ${d.to}::uuid left join levels n on n.championship_id = h.id and n.master_level_id = l.master_level_id left join results s on s.registration_id = g.id and s.deleted_at is null
      where g.championship_id = ${d.from}::uuid and g.deleted_at is null and g.status = 'approved' and (${d.top}::int is null or s.position <= ${d.top}::int) order by l.sort_order, g.roll_no`;
    const go = rows.filter((r) => !r.here && r.covered && r.level_id), out: BringPreview = { ready: go.length, already: rows.filter((r) => r.here).length, outside: rows.filter((r) => !r.here && !r.covered).length, noLevel: rows.filter((r) => !r.here && r.covered && !r.level_id).length, levels: [...Map.groupBy(go, (r) => r.code)].map(([code, l]) => ({ code, n: l.length })), newRolls: go.filter((r) => r.taken).length, done: false };
    if (!commit) return out; if (!go.length) throw new AppError('There is nobody new to bring.');
    const clash = go.filter((r) => r.taken), fresh = clash.length ? await nextRolls(tx, ctx, d.to, clash.length, new Set(go.map((r) => r.roll_no.toUpperCase()))) : []; clash.forEach((r, i) => { r.roll_no = fresh[i]!; });
    for (let i = 0; i < go.length; i += 2000) await tx.registrations.createMany({ data: go.slice(i, i + 2000).map((r) => ({ id: randomUUID(), org_id: ctx.org.id, championship_id: d.to, student_id: r.student_id, centre_id: r.centre_id, level_id: r.level_id!, shift_id: r.shift_id, roll_no: r.roll_no, status: 'approved' })) });
    await audit(tx, ctx, 'student.brought', 'championship', d.to, { from: d.from, top: d.top, count: go.length }); return { ...out, done: true };
  }, 90_000); }
