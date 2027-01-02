import { z } from 'zod';
import { AppError, audit, db, dbUser, need, pool, Prisma, type Ctx, type Org, type Tx } from './db';
import { addsDemo } from './demo';
import { fitBands } from './grades';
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
export const STAGES = { district: 'District', zone: 'Zone', state: 'State', national: 'National', open: 'Open to all' } as const;
export const SUBJECTS = { abacus: 'Abacus', vedic: 'Vedic maths', school: 'School maths', mixed: 'Abacus and Vedic maths' } as const;
const ids = z.array(z.uuid()).max(2000).default([]), oneOf = <T extends object>(o: T) => z.union([z.enum(Object.keys(o) as [string]), z.literal('')]).nullish().transform((v) => v || null);
const Who = { stage: oneOf(STAGES), subject: oneOf(SUBJECTS), zone_ids: ids, centre_ids: ids };
const note = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
/** Where it takes place and whom to call. */
const Place = { venue: note(160), address: note(300), map_url: z.union([z.url({ protocol: /^https?$/, error: 'Paste the whole map link, starting with https://' }), z.literal('')]).nullish().transform((v) => v || null), contact_name: note(80), contact_phone: note(20), notes: note(600) };
const ChampIn = z.object({ name: z.string().trim().min(2, 'Enter a name').max(100), year: z.coerce.number().int().min(2000).max(2100), ...Place, event_date: z.string().optional(), copyFrom: z.string().optional(), ...Who, /** Only these levels. Left out: every level in the company's list. */ levels: z.array(z.uuid()).optional(), max_marks: z.coerce.number().positive().max(10000).default(100) });
/** Ids from the form, but only ones that belong to this company. */
async function ownIds(tx: Tx, d: { zone_ids: string[]; centre_ids: string[] }) {
  const z = d.zone_ids.length ? await tx.zones.count({ where: { id: { in: d.zone_ids } } }) : 0, c = d.centre_ids.length ? await tx.centres.count({ where: { id: { in: d.centre_ids } } }) : 0;
  if (z !== new Set(d.zone_ids).size || c !== new Set(d.centre_ids).size) throw new AppError('A zone or centre was not found. Open the form again.');
}
export async function createChampionship(ctx: Ctx, input: unknown) { need(ctx, 'setup.manage'); const d = ChampIn.parse(input);
  if (d.levels && !d.levels.length && !d.copyFrom) throw new AppError('Choose at least one level.');
  return db(ctx, async (tx) => { await ownIds(tx, d);
    const src = d.copyFrom ? await tx.championships.findUnique({ where: { id: d.copyFrom }, include: { levels: { include: { grade_bands: true } } } }) : null, halls = src ? await tx.halls.findMany({ where: { championship_id: src.id } }) : [], newLevel = new Map<string, string>();
    const h = await tx.championships.create({ data: { org_id: ctx.org.id, name: d.name, year: d.year, status: 'active', stage: d.stage, subject: d.subject, zone_ids: d.zone_ids, centre_ids: d.centre_ids, venue: d.venue ?? src?.venue, address: d.address ?? (d.venue ? null : src?.address), map_url: d.map_url ?? (d.venue ? null : src?.map_url), contact_name: d.contact_name ?? src?.contact_name, contact_phone: d.contact_phone ?? src?.contact_phone, notes: d.notes ?? src?.notes, event_date: d.event_date ? new Date(d.event_date) : null, ranking_rule: (src?.ranking_rule as object) ?? { type: 'strict', scope: 'championship' } } });
    if (src) for (const l of src.levels) { // levels, maximum marks and grade tables come along; students do not
      const n = await tx.levels.create({ data: { org_id: ctx.org.id, championship_id: h.id, master_level_id: l.master_level_id, code: l.code, sort_order: l.sort_order, max_marks: l.max_marks, rank_by: l.rank_by } }); newLevel.set(l.id, n.id);
      if (l.grade_bands.length) await tx.grade_bands.createMany({ data: l.grade_bands.map((b) => ({ org_id: ctx.org.id, championship_id: h.id, level_id: n.id, shift_id: b.shift_id, position: b.position, min_marks: b.min_marks, max_marks: b.max_marks })) });
    } else {
      const ms = await tx.master_levels.findMany({ where: d.levels ? { id: { in: d.levels } } : {} });
      await tx.levels.createMany({ data: ms.map((m) => ({ org_id: ctx.org.id, championship_id: h.id, master_level_id: m.id, code: m.code, sort_order: m.sort_order, max_marks: d.max_marks })) });
    }
    if (halls.length && (!d.venue || d.venue === src?.venue)) await tx.halls.createMany({ data: halls.map((x) => ({ org_id: ctx.org.id, championship_id: h.id, name: x.name, place: x.place, shift_id: x.shift_id, level_ids: x.level_ids.map((l) => newLevel.get(l)!).filter(Boolean) })) }); // the same place has the same halls
    await audit(tx, ctx, 'championship.created', 'championship', h.id, { name: d.name, copyFrom: d.copyFrom ?? null }); return h;
  }); }
export async function updateChampionship(ctx: Ctx, id: string, input: unknown) { need(ctx, 'setup.manage');
  const d = z.object({ name: z.string().trim().min(2).max(100), year: z.coerce.number().int().min(2000).max(2100), ...Place, event_date: z.string().optional(), status: z.enum(['draft', 'active', 'archived']), ...Who }).parse(input);
  await db(ctx, async (tx) => { await ownIds(tx, d);
    const [out] = await tx.$queryRaw<{ n: number; centres: number }[]>`select count(*)::int as n, count(distinct g.centre_id)::int as centres from registrations g where g.championship_id = ${id}::uuid and g.deleted_at is null and not cup_covers(${d.zone_ids}::uuid[], ${d.centre_ids}::uuid[], g.centre_id)`;
    if (out!.n) throw new AppError(`${out!.n} registered students belong to ${out!.centres} ${out!.centres === 1 ? 'centre' : 'centres'} you left out. Add those centres, or remove the students first.`);
    await tx.championships.update({ where: { id }, data: { ...d, event_date: d.event_date ? new Date(d.event_date) : null } }); await audit(tx, ctx, 'championship.updated', 'championship', id, d); }); }

/** Prisma filter: the centres that take part in this championship. */
export async function partOf(tx: Tx, championship: string) { const h = await tx.championships.findUnique({ where: { id: championship }, select: { zone_ids: true, centre_ids: true } }); return !h || (!h.zone_ids.length && !h.centre_ids.length) ? {} : { OR: [{ zone_id: { in: h.zone_ids } }, { id: { in: h.centre_ids } }] }; }

/** Everything the filter bars and dropdowns need. Already limited to the caller's scope by row policies. */
export const lookups = (ctx: Ctx, championshipId: string | null) => db(ctx, async (tx) => ({
  zones: await tx.zones.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  shifts: await tx.shifts.findMany({ orderBy: { sort_order: 'asc' }, select: { id: true, name: true, timing: true } }),
  centres: await tx.centres.findMany({ where: championshipId ? await partOf(tx, championshipId) : {}, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, zone_id: true, shift_id: true, status: true } }),
  levels: championshipId ? (await tx.levels.findMany({ where: { championship_id: championshipId }, orderBy: { sort_order: 'asc' }, select: { id: true, code: true, max_marks: true, master_level_id: true, rank_by: true } })).map((l) => ({ ...l, max_marks: Number(l.max_marks) })) : [],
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
  return db(ctx, async (tx) => { const [t] = await tx.$queryRaw<{ top: number | null }[]>`select max(s.marks)::float as top from results s join registrations g on g.id = s.registration_id where g.level_id = ${id}::uuid and s.deleted_at is null`; if (t?.top && t.top > max_marks) throw new AppError(`A student already has ${t.top} marks in this level.`); const l = await tx.levels.update({ where: { id }, data: { max_marks } }), bands = await tx.grade_bands.findMany({ where: { level_id: id } }); let fitted = false;
    // A range above the new full marks can never be reached, so the whole table is made to fit.
    for (const [shift_id, bs] of Map.groupBy(bands, (b) => b.shift_id)) { const from = Math.max(...bs.map((b) => Number(b.max_marks))); if (from <= max_marks) continue; fitted = true; await tx.grade_bands.deleteMany({ where: { level_id: id, shift_id } });
      await tx.grade_bands.createMany({ data: fitBands(bs.map((b) => ({ position: b.position, min: Number(b.min_marks), max: Number(b.max_marks) })), from, max_marks).map((b) => ({ org_id: ctx.org.id, championship_id: l.championship_id, level_id: id, shift_id, position: b.position, min_marks: b.min, max_marks: b.max })) }); }
    if (fitted) await tx.$executeRaw`select recompute_positions(${l.championship_id}::uuid, ${id}::uuid)`; await audit(tx, ctx, 'level.max_marks', 'level', id, { max_marks, fitted }); return { fitted }; }); };
export const removeLevel = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.levels.delete({ where: { id } })).then(() => {}).catch(uniq('Level')); };
export const saveZone = (ctx: Ctx, id: string | null, nameIn: string) => { need(ctx, 'setup.manage'); const name = z.string().trim().min(2).max(60).parse(nameIn); return db(ctx, (tx) => (id ? tx.zones.update({ where: { id }, data: { name } }) : tx.zones.create({ data: { org_id: ctx.org.id, name } }))).then(() => {}).catch(uniq(`Zone ${name}`)); };
export const removeZone = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.zones.delete({ where: { id } })).then(() => {}).catch(uniq('Zone')); };
export const removeShift = (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); return db(ctx, (tx) => tx.shifts.delete({ where: { id } })).then(() => {}).catch(uniq('Shift')); };

// ---- centres ----
export const CENTRE_KINDS = { centre: 'Centre', school: 'School', academy: 'Academy', franchise: 'Franchise' } as const;
const CentreIn = z.object({ code: z.string().trim().min(1).max(12), name: z.string().trim().min(2).max(100), kind: z.enum(Object.keys(CENTRE_KINDS) as [keyof typeof CENTRE_KINDS]).default('centre'), zone_id: z.uuid('Choose a zone'), shift_id: z.union([z.uuid(), z.literal('')]).optional().transform((v) => v || null), contact_person: z.string().trim().max(80).optional().transform((v) => v || null), phone: z.string().trim().max(20).optional().transform((v) => v || null), email: z.union([z.email(), z.literal('')]).optional().transform((v) => v || null), address: z.string().trim().max(300).optional().transform((v) => v || null), status: z.enum(['active', 'inactive', 'pending']).default('active') });
export type CentreFilter = { q?: string; zone?: string; shift?: string; status?: string; kind?: string; /** students in this championship */ has?: 'yes' | 'no'; phone?: 'yes' | 'no'; championship?: string | null };
const enrolled = (f: CentreFilter) => Prisma.sql`(select count(*)::int from registrations g where g.centre_id = c.id and g.deleted_at is null and g.championship_id = ${f.championship ?? null}::uuid)`;
const centreWhere = (f: CentreFilter) => Prisma.sql`(${f.q || null}::text is null or c.name ilike '%' || ${f.q || null} || '%' or c.code ilike ${f.q || null} || '%' or c.phone ilike '%' || ${f.q || null} || '%' or c.contact_person ilike '%' || ${f.q || null} || '%') and (${f.zone || null}::uuid is null or c.zone_id = ${f.zone || null}::uuid) and (${f.shift || null}::uuid is null or c.shift_id = ${f.shift || null}::uuid) and (${f.status || null}::text is null or c.status = ${f.status || null}) and (${f.kind || null}::text is null or c.kind = ${f.kind || null})
  and (${f.phone || null}::text is null or (coalesce(c.phone, '') <> '') = (${f.phone || null}::text = 'yes')) and (${f.has || null}::text is null or (${enrolled(f)} > 0) = (${f.has || null}::text = 'yes'))`;
export type CentreRow = { id: string; code: string; name: string; kind: string; zone_id: string; shift_id: string | null; contact_person: string | null; phone: string | null; email: string | null; address: string | null; status: string; zone: string; shift: string | null; students: number };
const centreRows = (tx: Tx, f: CentreFilter, page = 1, size = 100000) => tx.$queryRaw<CentreRow[]>`select c.id, c.code, c.name, c.kind, c.zone_id, c.shift_id, c.contact_person, c.phone, c.email, c.address, c.status, z.name as zone, s.name as shift,
      ${enrolled(f)} as students
    from centres c join zones z on z.id = c.zone_id left join shifts s on s.id = c.shift_id
    where ${centreWhere(f)} order by c.status = 'pending' desc, c.code limit ${size} offset ${(page - 1) * size}`;
export const listCentres = (ctx: Ctx, f: CentreFilter) => { need(ctx, 'centres.view'); return db(ctx, (tx) => centreRows(tx, f)); };
/** One page of the list. A page behind the last one gives the last one. */
export const centrePage = (ctx: Ctx, f: CentreFilter, pageIn: number, size = 25) => { need(ctx, 'centres.view'); return db(ctx, async (tx) => { const [{ total }] = await tx.$queryRaw<[{ total: number }]>`select count(*)::int as total from centres c where ${centreWhere(f)}`, page = Math.min(pageIn, Math.max(1, Math.ceil(total / size))); return { rows: await centreRows(tx, f, page, size), total, page, size }; }); };
/** Takes a centre out for good, with its logins. A centre that still has students is kept, because their results would go with it: close it instead. */
export const deleteCentre = async (ctx: Ctx, id: string) => { need(ctx, 'setup.manage'); const users = await db(ctx, async (tx) => { const c = await tx.centres.findUnique({ where: { id: z.uuid().parse(id) } }); if (!c) throw new AppError('Centre was not found.', 404); const what = `${c.code} ${c.name}`;
    const [n] = await tx.$queryRaw<[{ entries: number; own: number }]>`select (select count(*)::int from registrations g where g.centre_id = ${id}::uuid and g.deleted_at is null) as entries, (select count(*)::int from students t where t.home_centre_id = ${id}::uuid and t.deleted_at is null and not student_registered(t.id)) as own`, left = Math.max(n.entries, n.own);
    if (left) throw new AppError(`${what} has ${left} ${left === 1 ? 'student' : 'students'}. Deleting it would take their results away. Remove the students first, or close the centre: it can no longer sign in and everything stays.`);
    const gone = { registration: { centre_id: id, deleted_at: { not: null } } }; await tx.certificates.deleteMany({ where: gone }); await tx.results.deleteMany({ where: gone }); await tx.registrations.deleteMany({ where: { centre_id: id, deleted_at: { not: null } } });
    await tx.students.deleteMany({ where: { home_centre_id: id, registrations: { none: {} } } }); // only students removed earlier are left here
    const ms = await tx.memberships.findMany({ where: { centre_id: id, org_id: ctx.org.id } }); await tx.centre_pins.deleteMany({ where: { user_id: { in: ms.map((m) => m.user_id) } } }); await tx.memberships.deleteMany({ where: { centre_id: id, org_id: ctx.org.id } });
    for (const h of await tx.championships.findMany({ where: { centre_ids: { has: id } } })) { const rest = h.centre_ids.filter((x) => x !== id); if (!rest.length && !h.zone_ids.length) throw new AppError(`${h.name} is only for this centre. Change that championship first.`); await tx.championships.update({ where: { id: h.id }, data: { centre_ids: rest } }); }
    await tx.centres.delete({ where: { id } }); await audit(tx, ctx, 'centre.deleted', 'centre', id, { code: c.code, name: c.name }); return ms.map((m) => m.user_id); });
  if (users.length) await pool.query('delete from "user" u where u.id = any($1) and not coalesce(u.super_admin, false) and not exists (select 1 from memberships m where m.user_id = u.id)', [users]); };
export const saveCentre = (ctx: Ctx, id: string | null, input: unknown) => { need(ctx, 'setup.manage'); const d = CentreIn.parse(input);
  return db(ctx, async (tx) => { const c = id ? await tx.centres.update({ where: { id }, data: d }) : await tx.centres.create({ data: { ...d, org_id: ctx.org.id, demo: await addsDemo(tx, ctx) } }); await audit(tx, ctx, id ? 'centre.updated' : 'centre.added', 'centre', c.id, { code: d.code, name: d.name }); return c.id; }).catch(uniq(`Centre code ${d.code}`)); };

export const auditLog = (ctx: Ctx) => { need(ctx, 'audit.view'); return db(ctx, (tx) => tx.audit_logs.findMany({ orderBy: { created_at: 'desc' }, take: 200 })); };
export type { Org };
