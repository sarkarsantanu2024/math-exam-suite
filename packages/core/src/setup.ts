import { z } from 'zod';
import { AppError, audit, db, dbUser, need, type Ctx, type Org } from './db';
import type { Role } from './permissions';

export const LEGACY_ZONES = ['East Bardhaman', 'West Bardhaman', 'Kolkata', 'Howrah', 'Direct', 'Hooghly', 'South 24 Parganas', 'North 24 Parganas', 'Murshidabad', 'East Medinipur', 'West Medinipur', 'Nadia', 'Birbhum', 'Bankura & Purulia', 'North Bengal', 'Bihar', 'Jharkhand', 'Odisha'];
export const MASTER_LEVELS = ['K - 1', 'K - 2', 'K - 3', 'BASIC', 'S.F', 'B.F', ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `L - ${n}`), ...[1, 2, 3, 4].map((n) => `V - ${n}`)];
/** "L-1", "l - 1" and "L 1" are the same level. */
export const levelKey = (code: string) => code.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

type Person = { id: string; name: string; super?: boolean };
const toOrg = (r: any): Org => ({ id: r.org_id ?? r.id, name: r.org_name ?? r.name, slug: r.slug, primary_color: r.primary_color, roll_pattern: r.roll_pattern, logo: r.logo ?? null });
export async function contextsFor(user: Person): Promise<Ctx[]> {
  const rows = await dbUser(user.id, (tx) => tx.$queryRaw<any[]>`select m.role, m.zone_id, m.centre_id, m.shift_ids, o.id, o.name, o.slug, o.primary_color, o.roll_pattern, o.logo, o.show_demo, m.demo from memberships m join organisations o on o.id = m.org_id where m.user_id = ${user.id} and m.deleted_at is null and o.status = 'active' and (o.show_demo or not m.demo) and (m.centre_id is null or app_centre_open(m.centre_id)) order by m.created_at`);
  return rows.map((r) => ({ userId: user.id, userName: user.name, role: r.role as Role, zoneId: r.zone_id, centreId: r.centre_id, shiftIds: r.shift_ids, org: toOrg(r), demo: r.demo ? 'only' : r.show_demo && r.role === 'owner' ? 'on' : undefined }));
}
export type PlatformOrg = { id: string; name: string; slug: string; primary_color: string; roll_pattern: string; phone: string | null; area: string | null; city: string | null; state: string | null; status: string; created_at: Date; owner_name: string | null; centres: number; students: number; logins: number };
/** Every company on the platform. Empty for anyone who is not a super admin: the database checks. */
export const platformOrgs = (userId: string) => dbUser(userId, (tx) => tx.$queryRaw<PlatformOrg[]>`select id, name, slug, primary_color, roll_pattern, phone, area, city, state, status, created_at, owner_name, centres::int, students::int, logins::int from platform_organisations()`);
export const setOrgStatus = (userId: string, orgId: string, status: 'active' | 'suspended') => dbUser(userId, (tx) => tx.$executeRaw`select platform_set_status(${orgId}::uuid, ${status})`).then(() => {});
/** A super admin works inside a company with organiser rights; every action carries their name in its history. */
export async function superContext(user: Person, orgId: string): Promise<Ctx | null> { const o = (await platformOrgs(user.id)).find((x) => x.id === orgId); if (!o) return null;
  const ctx: Ctx = { userId: user.id, userName: `${user.name} (super admin)`, role: 'owner', zoneId: null, centreId: null, shiftIds: [], org: toOrg(o), super: true };
  const x = await db(ctx, (tx) => tx.organisations.findUnique({ where: { id: orgId }, select: { logo: true, show_demo: true } })); ctx.org.logo = x?.logo ?? null; ctx.demo = x?.show_demo ? 'on' : undefined; return ctx; }

export async function createOrg(user: Person, d: { name: string; phone?: string; area?: string; city?: string; state?: string }) {
  const name = z.string().trim().min(2, 'Enter the company or centre name').max(80).parse(d.name), base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
  const id = (await dbUser(user.id, (tx) => tx.$queryRaw<{ id: string }[]>`select create_organisation(${name}, ${base}, ${d.phone ?? null}, ${d.area ?? null}, ${d.city ?? null}, ${d.state ?? null}) as id`))[0]!.id;
  const ctx = (await contextsFor(user)).find((c) => c.org.id === id)!;
  await db(ctx, async (tx) => {
    await tx.zones.createMany({ data: LEGACY_ZONES.map((z) => ({ org_id: id, name: z })) });
    await tx.shifts.createMany({ data: ['Shift 1', 'Shift 2'].map((s, i) => ({ org_id: id, name: s, sort_order: i + 1 })) });
    await tx.master_levels.createMany({ data: MASTER_LEVELS.map((c, i) => ({ org_id: id, code: c, code_key: levelKey(c), sort_order: (i + 1) * 10 })) });
    await audit(tx, ctx, 'organisation.created', 'organisation', id);
  });
  return ctx;
}
export const updateOrg = (ctx: Ctx, input: unknown) => { need(ctx, 'org.manage');
  const d = z.object({ name: z.string().trim().min(2).max(80), roll_pattern: z.string().trim().max(20).regex(/\{n(:\d)?\}/, 'The pattern needs {n}, for example G-{n:3}') }).parse(input);
  return db(ctx, async (tx) => { await tx.organisations.update({ where: { id: ctx.org.id }, data: d }); await audit(tx, ctx, 'organisation.updated', 'organisation', ctx.org.id, d); }); };

// ---- championships ----
export const listChampionships = (ctx: Ctx) => db(ctx, (tx) => tx.championships.findMany({ where: { deleted_at: null }, orderBy: [{ demo: 'asc' }, { year: 'desc' }, { created_at: 'desc' }], include: { _count: { select: { registrations: { where: { deleted_at: null } }, levels: true } } } }));
const ChampIn = z.object({ name: z.string().trim().min(2).max(100), year: z.coerce.number().int().min(2000).max(2100), venue: z.string().trim().max(160).optional(), event_date: z.string().optional(), copyFrom: z.string().optional() });
export async function createChampionship(ctx: Ctx, input: unknown) { need(ctx, 'setup.manage'); const d = ChampIn.parse(input);
  return db(ctx, async (tx) => {
    const src = d.copyFrom ? await tx.championships.findUnique({ where: { id: d.copyFrom }, include: { levels: { include: { grade_bands: true } } } }) : null;
    const h = await tx.championships.create({ data: { org_id: ctx.org.id, name: d.name, year: d.year, status: 'active', venue: d.venue || src?.venue, event_date: d.event_date ? new Date(d.event_date) : null, ranking_rule: (src?.ranking_rule as object) ?? { type: 'strict', scope: 'championship' } } });
    if (src) for (const l of src.levels) { // levels, maximum marks and grade tables come along; students do not
      const n = await tx.levels.create({ data: { org_id: ctx.org.id, championship_id: h.id, master_level_id: l.master_level_id, code: l.code, sort_order: l.sort_order, max_marks: l.max_marks } });
      if (l.grade_bands.length) await tx.grade_bands.createMany({ data: l.grade_bands.map((b) => ({ org_id: ctx.org.id, championship_id: h.id, level_id: n.id, shift_id: b.shift_id, position: b.position, min_marks: b.min_marks, max_marks: b.max_marks })) });
    } else {
      const ms = await tx.master_levels.findMany();
      await tx.levels.createMany({ data: ms.map((m) => ({ org_id: ctx.org.id, championship_id: h.id, master_level_id: m.id, code: m.code, sort_order: m.sort_order, max_marks: 100 })) });
    }
    await audit(tx, ctx, 'championship.created', 'championship', h.id, { name: d.name, copyFrom: d.copyFrom ?? null }); return h;
  }); }
export async function updateChampionship(ctx: Ctx, id: string, input: unknown) { need(ctx, 'setup.manage');
  const d = z.object({ name: z.string().trim().min(2).max(100), year: z.coerce.number().int().min(2000).max(2100), venue: z.string().trim().max(160).optional(), event_date: z.string().optional(), status: z.enum(['draft', 'active', 'archived']) }).parse(input);
  await db(ctx, async (tx) => { await tx.championships.update({ where: { id }, data: { ...d, venue: d.venue || null, event_date: d.event_date ? new Date(d.event_date) : null } }); await audit(tx, ctx, 'championship.updated', 'championship', id, d); }); }

/** Everything the filter bars and dropdowns need. Already limited to the caller's scope by row policies. */
export const lookups = (ctx: Ctx, championshipId: string | null) => db(ctx, async (tx) => ({
  zones: await tx.zones.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  shifts: await tx.shifts.findMany({ orderBy: { sort_order: 'asc' }, select: { id: true, name: true, timing: true } }),
  centres: await tx.centres.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, zone_id: true, shift_id: true, status: true } }),
  levels: championshipId ? (await tx.levels.findMany({ where: { championship_id: championshipId }, orderBy: { sort_order: 'asc' }, select: { id: true, code: true, max_marks: true, master_level_id: true } })).map((l) => ({ ...l, max_marks: Number(l.max_marks) })) : [],
}));
export type Lookups = Awaited<ReturnType<typeof lookups>>;

// ---- levels, zones, shifts ----
const uniq = (what: string) => (e: any): never => { if (e?.code === 'P2002' || /unique|duplicate key/i.test(String(e?.message))) throw new AppError(`${what} already exists.`); if (e?.code === 'P2003' || /foreign key/i.test(String(e?.message))) throw new AppError(`${what} is in use, so it cannot be removed.`); throw e; };
export const masterLevels = (ctx: Ctx) => db(ctx, (tx) => tx.master_levels.findMany({ orderBy: { sort_order: 'asc' } }));
export const addMasterLevel = (ctx: Ctx, codeIn: string) => { need(ctx, 'setup.manage'); const code = z.string().trim().min(1).max(20).parse(codeIn); if (!levelKey(code)) throw new AppError('Enter a level name.');
  return db(ctx, async (tx) => { const last = await tx.master_levels.aggregate({ _max: { sort_order: true } }); const m = await tx.master_levels.create({ data: { org_id: ctx.org.id, code, code_key: levelKey(code), sort_order: (last._max.sort_order ?? 0) + 10 } }); await audit(tx, ctx, 'level.added_to_list', 'master_level', m.id, { code }); return m; }).catch(uniq(`Level ${code}`)); };
export const addLevel = (ctx: Ctx, championshipId: string, masterId: string, max: number) => { need(ctx, 'setup.manage'); const max_marks = z.coerce.number().positive().max(10000).parse(max);
  return db(ctx, async (tx) => { const m = await tx.master_levels.findUniqueOrThrow({ where: { id: masterId } }); await tx.levels.create({ data: { org_id: ctx.org.id, championship_id: championshipId, master_level_id: m.id, code: m.code, sort_order: m.sort_order, max_marks } }); }).catch(uniq('Level')); };
export const setLevelMax = (ctx: Ctx, id: string, max: unknown) => { need(ctx, 'setup.manage'); const max_marks = z.coerce.number().positive().max(10000).parse(max);
  return db(ctx, async (tx) => { const [t] = await tx.$queryRaw<{ top: number | null }[]>`select max(s.marks)::float as top from results s join registrations g on g.id = s.registration_id where g.level_id = ${id}::uuid and s.deleted_at is null`; if (t?.top && t.top > max_marks) throw new AppError(`A student already has ${t.top} marks in this level.`); await tx.levels.update({ where: { id }, data: { max_marks } }); await audit(tx, ctx, 'level.max_marks', 'level', id, { max_marks }); }); };
export const removeLevel = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.levels.delete({ where: { id } })).then(() => {}).catch(uniq('Level')); };
export const saveZone = (ctx: Ctx, id: string | null, nameIn: string) => { need(ctx, 'setup.manage'); const name = z.string().trim().min(2).max(60).parse(nameIn); return db(ctx, (tx) => (id ? tx.zones.update({ where: { id }, data: { name } }) : tx.zones.create({ data: { org_id: ctx.org.id, name } }))).then(() => {}).catch(uniq(`Zone ${name}`)); };
export const removeZone = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.zones.delete({ where: { id } })).then(() => {}).catch(uniq('Zone')); };
export const saveShift = (ctx: Ctx, id: string | null, input: unknown) => { need(ctx, 'setup.manage'); const d = z.object({ name: z.string().trim().min(1).max(40), timing: z.string().trim().max(80).optional() }).parse(input);
  return db(ctx, async (tx) => { if (id) await tx.shifts.update({ where: { id }, data: { name: d.name, timing: d.timing || null } }); else await tx.shifts.create({ data: { org_id: ctx.org.id, name: d.name, timing: d.timing || null, sort_order: (await tx.shifts.count()) + 1 } }); }).catch(uniq(`Shift ${d.name}`)); };
export const removeShift = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.shifts.delete({ where: { id } })).then(() => {}).catch(uniq('Shift')); };

// ---- centres ----
export const CENTRE_KINDS = { centre: 'Centre', school: 'School', academy: 'Academy', franchise: 'Franchise' } as const;
const CentreIn = z.object({ code: z.string().trim().min(1).max(12), name: z.string().trim().min(2).max(100), kind: z.enum(Object.keys(CENTRE_KINDS) as [keyof typeof CENTRE_KINDS]).default('centre'), zone_id: z.uuid('Choose a zone'), shift_id: z.union([z.uuid(), z.literal('')]).optional().transform((v) => v || null), contact_person: z.string().trim().max(80).optional().transform((v) => v || null), phone: z.string().trim().max(20).optional().transform((v) => v || null), email: z.union([z.email(), z.literal('')]).optional().transform((v) => v || null), address: z.string().trim().max(300).optional().transform((v) => v || null), status: z.enum(['active', 'inactive', 'pending']).default('active') });
export const listCentres = (ctx: Ctx, f: { q?: string; zone?: string; shift?: string; status?: string; championship?: string | null }) => { need(ctx, 'centres.view');
  return db(ctx, (tx) => tx.$queryRaw<any[]>`select c.id, c.code, c.name, c.kind, c.zone_id, c.shift_id, c.contact_person, c.phone, c.email, c.address, c.status, z.name as zone, s.name as shift,
      (select count(*)::int from registrations g where g.centre_id = c.id and g.deleted_at is null and g.championship_id = ${f.championship ?? null}::uuid) as students
    from centres c join zones z on z.id = c.zone_id left join shifts s on s.id = c.shift_id
    where (${f.q || null}::text is null or c.name ilike '%' || ${f.q || null} || '%' or c.code ilike ${f.q || null} || '%') and (${f.zone || null}::uuid is null or c.zone_id = ${f.zone || null}::uuid) and (${f.shift || null}::uuid is null or c.shift_id = ${f.shift || null}::uuid) and (${f.status || null}::text is null or c.status = ${f.status || null}) order by c.status = 'pending' desc, c.code`); };
export const saveCentre = (ctx: Ctx, id: string | null, input: unknown) => { need(ctx, 'setup.manage'); const d = CentreIn.parse(input);
  return db(ctx, async (tx) => { const c = id ? await tx.centres.update({ where: { id }, data: d }) : await tx.centres.create({ data: { ...d, org_id: ctx.org.id } }); await audit(tx, ctx, id ? 'centre.updated' : 'centre.added', 'centre', c.id, { code: d.code, name: d.name }); return c.id; }).catch(uniq(`Centre code ${d.code}`)); };

export const auditLog = (ctx: Ctx) => { need(ctx, 'audit.view'); return db(ctx, (tx) => tx.audit_logs.findMany({ orderBy: { created_at: 'desc' }, take: 200 })); };
export type { Org };
