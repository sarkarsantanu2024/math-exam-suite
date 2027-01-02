import { randomUUID } from 'node:crypto';
import { AppError, audit, db, need, type Ctx, type Tx } from './db';
import { recompute } from './marks';

const NAMES = ['Aarav', 'Diya', 'Rohan', 'Ishita', 'Kabir', 'Meera', 'Arjun', 'Tania', 'Vihaan', 'Puja'], MARKS = [98, 95, 92, 88, 84, 79, 73, 66, 58, 45];
const BANDS = [[96, 100], [91, 95], [81, 90], [71, 80], [50, 70]] as const;
/** Shows or hides everything made up. Only the organiser, or a super admin inside the company. Switching on the first time makes the demo data. */
export async function setDemo(ctx: Ctx, on: boolean): Promise<string | null> { if (ctx.role !== 'owner') throw new AppError('Only the organiser can switch demo data.', 403);
  const id = on ? await makeDemo(ctx) : null; await db(ctx, async (tx) => { await tx.organisations.update({ where: { id: ctx.org.id }, data: { show_demo: on } }); await audit(tx, ctx, on ? 'demo.shown' : 'demo.hidden', 'organisation', ctx.org.id); }); return id; }
const demoChampionship = async (ctx: Ctx) => (await db({ ...ctx, demo: 'on' }, (tx) => tx.championships.findFirst({ where: { demo: true, deleted_at: null }, select: { id: true } })))?.id ?? null;
/** One made-up championship: L - 1 waits to be scanned, L - 2 already has results. Made once per company, all or nothing. */
async function makeDemo(me: Ctx): Promise<string> { const ctx: Ctx = { ...me, demo: 'on' }, have = await demoChampionship(ctx); if (have) return have; need(ctx, 'setup.manage');
  return db(ctx, async (tx) => { const org_id = ctx.org.id, zone = await tx.zones.findFirst({ orderBy: { name: 'asc' } }), shifts = await tx.shifts.findMany({ orderBy: { sort_order: 'asc' }, take: 2 }), masters = await tx.master_levels.findMany({ orderBy: { sort_order: 'asc' } }), two = [masters.find((m) => m.code === 'L - 1') ?? masters[0], masters.find((m) => m.code === 'L - 2') ?? masters[1]];
    if (!zone || !shifts.length || !two[0] || !two[1]) throw new AppError('Add a zone, a shift and two levels in Setup first.');
    const h = await tx.championships.create({ data: { org_id, name: 'Demo Championship', year: new Date().getFullYear(), status: 'active', demo: true } }), c = await tx.centres.create({ data: { org_id, code: 'DEMO', name: 'Demo Centre', zone_id: zone.id, demo: true } });
    for (const [n, m] of two.entries()) { const l = await tx.levels.create({ data: { org_id, championship_id: h.id, master_level_id: m!.id, code: m!.code, sort_order: m!.sort_order, max_marks: 100 } });
      await tx.grade_bands.createMany({ data: BANDS.map(([min_marks, max_marks], i) => ({ org_id, championship_id: h.id, level_id: l.id, position: i + 1, min_marks, max_marks })) });
      const kids = NAMES.map((name, i) => ({ student: randomUUID(), reg: randomUUID(), name: `Demo ${name}`, roll: `DEMO-${n + 1}${String(i + 1).padStart(2, '0')}`, shift: shifts[i % shifts.length]!.id }));
      await tx.students.createMany({ data: kids.map((k) => ({ id: k.student, org_id, home_centre_id: c.id, name: k.name })) }); await tx.registrations.createMany({ data: kids.map((k) => ({ id: k.reg, org_id, championship_id: h.id, student_id: k.student, centre_id: c.id, level_id: l.id, shift_id: k.shift, roll_no: k.roll, status: 'approved' })) });
      if (n) { await tx.results.createMany({ data: kids.map((k, i) => ({ org_id, championship_id: h.id, registration_id: k.reg, marks: MARKS[i]!, original_marks: MARKS[i]!, source: 'manual', published_at: new Date() })) }); await recompute(tx, h.id, l.id); } }
    await audit(tx, ctx, 'demo.created', 'championship', h.id); return h.id; }, 60_000).catch(async (e) => { const other = await demoChampionship(ctx); if (other) return other; throw e; }); } // two people may switch it on together
/** Is what this person adds now demo data? Yes for a demo login, and for the organiser of a made-up company until it opens a real championship. */
export const addsDemo = async (tx: Tx, ctx: Ctx) => ctx.demo === 'only' || (ctx.demo === 'on' && !!(await tx.organisations.findUnique({ where: { id: ctx.org.id }, select: { demo: true } }))?.demo && !(await tx.championships.count({ where: { demo: false, deleted_at: null } })));
/** Turns everything in a company into demo data that the switch hides: championship, centres, and the logins that belong to them. */
export const markDemo = async (ctx: Ctx, championship: string) => { await db({ ...ctx, demo: 'on' }, async (tx) => { const org_id = ctx.org.id; await tx.championships.update({ where: { id: championship }, data: { demo: true } }); await tx.centres.updateMany({ where: { org_id }, data: { demo: true } }); await tx.memberships.updateMany({ where: { org_id, role: { not: 'owner' } }, data: { demo: true } }); await tx.organisations.update({ where: { id: org_id }, data: { show_demo: true, demo: true } }); }, 60_000); };
/** Levels of the demo championship, or of all others. */
export const demoLevels = (ctx: Ctx, demo: boolean) => db(ctx, async (tx) => (await tx.$queryRaw<{ id: string }[]>`select demo_levels(${demo}) as id`).map((r) => r.id));
