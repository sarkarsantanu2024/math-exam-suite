import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { auth } from './auth';
import { AppError, audit, db, dbUser, need, pool, prisma, rateLimit, type Ctx, type Tx } from './db';
import { addsDemo } from './demo';
import { ADMINS, notify } from './notify';
import { can, ROLES, type Role } from './permissions';
import { dropPin, keepPin, keepsPin, openPin } from './pins';
import { createOrg } from './setup';
import { centrePrefix, centreUsername, madeForCentre, suggestUsername } from './username';

/** Never handed out by newPin(). */
const OBVIOUS = new Set(['1234', '4321', '2580', '1212', '1122', '2000', '6969', ...Array.from({ length: 10 }, (_, d) => String(d).repeat(4))]);
export const Pin = z.string().regex(/^\d{4}$/, 'The PIN is 4 digits'); // people may choose any 4 digits, easy ones too
export const Phone = z.string().transform((p) => p.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')).pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10 digit mobile number'));
const Username = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9._-]{2,39}$/, 'Username: 3 to 40 letters or numbers, starting with a letter');
const newPin = () => { for (;;) { const p = String(randomInt(10000)).padStart(4, '0'); if (!OBVIOUS.has(p)) return p; } };

/** user + credential in one step, without opening a session for them. */
async function createUser(d: { name: string; username?: string; phone?: string; pin: string }) {
  const id = randomUUID(), hash = await (await auth.$context).password.hash(d.pin), c = await pool.connect();
  try { await c.query('begin');
    await c.query('insert into "user"(id, name, email, username, phone) values ($1,$2,$3,$4,$5)', [id, d.name, `${id}@login.local`, d.username ?? null, d.phone ?? null]);
    await c.query(`insert into account(id, "accountId", "providerId", "userId", password) values ($1,$2,'credential',$2,$3)`, [randomUUID(), id, hash]); await c.query('commit'); return id;
  } catch (e: any) { await c.query('rollback'); if (e.code === '23505') throw new AppError(/phone/.test(String(e.constraint)) ? 'This phone number already has an account. Sign in instead.' : `Username ${d.username} is taken. Try ${d.username!.slice(0, 36)}${randomInt(10, 1000)}, or choose another.`); throw e; } finally { c.release(); }
}

export const SignUp = z.object({ name: z.string().trim().min(2, 'Enter your name').max(80), company: z.string().trim().min(2, 'Enter the company or centre name').max(80), phone: Phone, username: Username.optional(), pin: Pin, confirm: z.string(), area: z.string().trim().min(2, 'Enter the area or locality').max(80), state: z.string().trim().min(2, 'Choose the state').max(60), city: z.string().trim().min(2, 'Enter the city').max(60) }).refine((d) => d.pin === d.confirm, { path: ['confirm'], message: 'The two PINs are not the same' });
export async function signUp(input: unknown, ip: string) { const d = SignUp.parse(input); await rateLimit(`signup:${ip}`, 200, 3600);
  const id = await createUser({ name: d.name, username: d.username, phone: d.phone, pin: d.pin }); const ctx = await createOrg({ id, name: d.name }, { name: d.company, phone: d.phone, area: d.area, city: d.city, state: d.state }); return ctx.org.id; }

export const CentreSignUp = z.object({ centre: z.string().trim().min(2, 'Enter the centre name').max(80), username: Username.optional(), pin: Pin, confirm: z.string(), code: z.string().trim().toLowerCase().max(60).optional() }).refine((d) => d.pin === d.confirm, { path: ['confirm'], message: 'The two PINs are not the same' });
/** A centre opens its own account with a name, a username and a PIN. Without a username one is made from the name. With an organiser code it asks to join that company; without one it stands alone. */
export async function signUpCentre(input: unknown, ip: string) { const d = CentreSignUp.parse(input); await rateLimit(`signup:${ip}`, 200, 3600);
  const stem = suggestUsername(d.centre).slice(0, 16) || 'centre'; let id = '', username = d.username ?? stem;
  for (let t = 0; !id; t++) try { id = await createUser({ name: d.centre, username, pin: d.pin }); } catch (e) { if (!(e instanceof AppError) || d.username || t > 6) throw e; username = `${stem}${randomInt(10, 10000)}`; }
  try {
    if (d.code) await dbUser(id, (tx) => tx.$queryRaw`select request_centre(${d.code}, ${d.centre})::text`);
    else { const c = await createOrg({ id, name: d.centre }, { name: d.centre }); await db(c, async (tx) => { const zone = (await tx.zones.findFirst({ where: { name: 'Direct' } }))!; await tx.centres.create({ data: { org_id: c.org.id, code: '001', name: d.centre, zone_id: zone.id } }); }); }
  } catch (e: any) { await pool.query('delete from "user" where id = $1', [id]); if (/unknown organiser code/.test(String(e?.message))) throw new AppError('No organiser has that code. Check it, or leave it empty.'); throw e; }
  return { username, waiting: !!d.code }; }
export const waitingFor = async (userId: string) => (await dbUser(userId, (tx) => tx.$queryRaw<{ organisation: string }[]>`select organisation from waiting_for()`))[0]?.organisation ?? null;

const WRONG = 'The phone number, username or PIN is not right.';
/** Phone or username plus PIN. Five wrong tries lock the account for 15 minutes, wherever they come from. */
export async function signIn(idIn: string, secret: string, ip: string, headers: Headers) {
  await rateLimit(`login-ip:${ip}`, 60, 600); const raw = idIn.trim().toLowerCase(), phone = Phone.safeParse(raw);
  const { rows: [u] } = await pool.query('select id, email, name, super_admin from "user" where username = $1 or phone = $2 limit 1', [raw, phone.success ? phone.data : null]);
  const key = `login:${u?.id ?? raw.slice(0, 60)}`; // unknown names count too, so replies do not reveal who exists
  try { await rateLimit(key, 5, 900); } catch { throw new AppError('Too many wrong tries. This login is locked for 15 minutes. Your organiser can reset the PIN.', 429); }
  if (!u) throw new AppError(WRONG, 401);
  try { await auth.api.signInEmail({ body: { email: u.email, password: secret }, headers }); } catch (e: any) { if (e?.status === 'UNAUTHORIZED' || e?.statusCode === 401) throw new AppError(WRONG, 401); throw e; }
  await prisma.$executeRaw`select clear_rate_limit(${key})`; return { id: u.id as string, super: !!u.super_admin };
}
async function setSecret(userId: string, secret: string, keepSession?: string) {
  const hash = await (await auth.$context).password.hash(secret); await pool.query(`update account set password = $2, "updatedAt" = now() where "userId" = $1 and "providerId" = 'credential'`, [userId, hash]);
  await pool.query('delete from session where "userId" = $1 and token is distinct from $2', [userId, keepSession ?? null]); await prisma.$executeRaw`select clear_rate_limit(${`login:${userId}`})`;
}
export async function changeOwnPin(user: { id: string; super: boolean }, sessionToken: string, current: string, next: string) {
  const secret = user.super ? z.string().min(10, 'Use at least 10 characters').max(100).parse(next) : Pin.parse(next); await rateLimit(`change:${user.id}`, 5, 900);
  const { rows: [a] } = await pool.query(`select password from account where "userId" = $1 and "providerId" = 'credential'`, [user.id]); if (!(await (await auth.$context).password.verify({ hash: a.password, password: current }))) throw new AppError('The current PIN is not right.');
  await setSecret(user.id, secret, sessionToken); await dbUser(user.id, (tx) => tx.$executeRaw`select forget_my_pin()`);
}
export const setContact = async (userId: string, email: string) => { const e = z.union([z.email('Enter a valid email'), z.literal('')]).parse(email.trim()); await pool.query('update "user" set contact_email = $2 where id = $1', [userId, e || null]); };

// ---- logins an organiser makes for centres, staff and examiners ----
const optId = z.union([z.uuid(), z.literal('')]).optional().transform((v) => v || null);
const Scope = z.object({ role: z.enum(Object.keys(ROLES) as [Role]), zone_id: optId, centre_id: optId, shift_ids: z.array(z.uuid()).default([]) });
async function scope(tx: Tx, ctx: Ctx, d: z.infer<typeof Scope>) {
  need(ctx, 'users.manage');
  if (d.role === 'owner' && ctx.role !== 'owner') throw new AppError('Only the organiser can add another organiser.', 403);
  if (d.role === 'zone_coordinator' && !(d.zone_id && (await tx.zones.findUnique({ where: { id: d.zone_id } })))) throw new AppError('Choose the zone for this person.');
  const centre = d.role === 'centre_admin' || d.role === 'centre_staff'; if (centre && !(d.centre_id && (await tx.centres.findUnique({ where: { id: d.centre_id } })))) throw new AppError('Choose the centre for this login.');
  return { role: d.role, zone_id: d.role === 'zone_coordinator' ? d.zone_id : null, centre_id: centre ? d.centre_id : null, shift_ids: d.role === 'examiner' ? d.shift_ids : [] };
}
export type Login = { id: string; user_id: string; role: Role; zone_id: string | null; centre_id: string | null; shift_ids: string[]; name: string; username: string | null; phone: string | null; zone: string | null; centre: string | null; last_seen: Date | null; /** centre and examiner logins only */ pin: string | null; /** the PIN was made before PINs were kept, so it can only be replaced */ lost: boolean; /** practice examiner */ demo: boolean };
export const listLogins = (ctx: Ctx) => { need(ctx, 'users.manage'); return db(ctx, async (tx) => (await tx.$queryRaw<(Login & { sealed: string | null; kept: boolean; code: string | null; cname: string | null })[]>`select p.data as sealed, p.user_id is not null as kept, c.code, c.name as cname, m.id, m.user_id, m.role, m.zone_id, m.centre_id, m.shift_ids, m.demo, u.name, u.username, u.phone, z.name as zone, c.code || ' ' || c.name as centre, (select max("updatedAt") from session s where s."userId" = u.id) as last_seen
  from memberships m join "user" u on u.id = m.user_id left join zones z on z.id = m.zone_id left join centres c on c.id = m.centre_id left join centre_pins p on p.user_id = m.user_id where m.org_id = ${ctx.org.id}::uuid and m.deleted_at is null and (not m.demo or app_demo() <> '') order by array_position(array['owner','admin','examiner','zone_coordinator','viewer','centre_admin','centre_staff'], m.role), c.code, u.name`).map(({ sealed, kept, code, cname, ...l }) => { const pin = openPin(l.user_id, sealed); return { ...l, pin, lost: !pin && (kept ? !!sealed : l.role === 'centre_admin' && !!l.username && madeForCentre(l.username, ctx.org.name, code ?? '', cname ?? '')) }; })); };
export async function createLogin(ctx: Ctx, input: unknown) { need(ctx, 'users.manage');
  const demo = (input as any)?.demo === 'on'; if (demo && ((input as any).role !== 'examiner' || ctx.demo !== 'on')) throw new AppError('A practice login is for an examiner, while demo data is on.');
  const d = Scope.extend({ name: z.string().trim().min(2, 'Enter the name').max(80), username: Username, pin: Pin }).parse(input), s = await db(ctx, (tx) => scope(tx, ctx, d)), id = await createUser(d);
  await db(ctx, async (tx) => { await tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id, ...s, demo: demo || (d.role !== 'owner' && await addsDemo(tx, ctx)) } }); await keepPin(tx, ctx, id, d.role, d.pin); await audit(tx, ctx, 'login.created', 'login', id, { username: d.username, role: d.role }); }); return { username: d.username, pin: d.pin }; }
/** Many examiner logins at once, each with its own PIN, numbered on from the last one: MMA-Examiner-01, MMA-Examiner-02 and so on. */
export async function createExaminers(ctx: Ctx, input: unknown) { need(ctx, 'users.manage'); const d = z.object({ count: z.coerce.number().int().min(1, 'Make at least 1 login').max(50, 'At most 50 logins at one time') }).parse(input);
  const { names, used } = await db(ctx, async (tx) => ({ names: (await tx.centres.findMany({ select: { name: true } })).map((c) => c.name), used: (await tx.$queryRaw<{ username: string | null }[]>`select u.username from memberships m join "user" u on u.id = m.user_id where m.org_id = ${ctx.org.id}::uuid and m.role = 'examiner'`).map((u) => Number(/-examiner-(\d+)$/.exec(u.username ?? '')?.[1] ?? 0)) })), prefix = centrePrefix(ctx.org.name, names);
  const made: { name: string; username: string; pin: string }[] = []; let n = Math.max(0, ...used), missed = 0;
  while (made.length < d.count) { n++; const no = String(n).padStart(2, '0'), name = `Examiner ${no}`, username = `${prefix}-examiner-${no}`, pin = newPin(); let id: string;
    try { id = await createUser({ name, username, pin }); } catch (e) { if (!(e instanceof AppError) || ++missed > 300) throw e; continue; } // another company with the same letters already has this number
    await db(ctx, async (tx) => { await tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id, role: 'examiner', demo: await addsDemo(tx, ctx) } }); await keepPin(tx, ctx, id, 'examiner', pin); }); made.push({ name, username, pin }); }
  await db(ctx, (tx) => audit(tx, ctx, 'login.created_for_examiners', 'login', null, { count: made.length })); return { made }; }
/** The name on the login, for example the person who works with it. It is shown beside every copy they scan. */
export const renameLogin = async (ctx: Ctx, id: string, nameIn: unknown) => { const name = z.string().trim().min(2, 'Enter the name').max(80).parse(nameIn), m = await db(ctx, (tx) => target(tx, ctx, id)); if ((await prisma.memberships.count({ where: { user_id: m.user_id, org_id: { not: ctx.org.id }, deleted_at: null } })) || (await prisma.user.findUnique({ where: { id: m.user_id } }))?.super_admin) throw new AppError('This login is used in more places, so its name cannot be changed here.', 403); await pool.query('update "user" set name = $2, "updatedAt" = now() where id = $1', [m.user_id, name]); await db(ctx, (tx) => audit(tx, ctx, 'login.renamed', 'login', m.user_id, { name })); };
/** Cards for every active centre, making the logins that are missing. With pins 'keep' nobody's PIN changes, so this can be done at any time. Usernames are named PREFIX-CENTRE-NAME. Usernames this app made earlier get the same form; ones a centre chose stay.
 *  'missing' replaces only PINs that were made before PINs were kept, 'all' replaces every one. */
export async function createCentreLogins(ctx: Ctx, input: unknown = {}) { need(ctx, 'users.manage');
  const o = z.object({ prefix: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9]{1,7}$/, 'The start of the username is 2 to 8 letters').optional(), pins: z.enum(['keep', 'missing', 'all']).default('keep') }).parse(input);
  const rows = await db(ctx, async (tx) => { const all = await addsDemo(tx, ctx); return tx.$queryRaw<{ id: string; code: string; name: string; demo: boolean; zone: string; user_id: string | null; username: string | null; sealed: string | null; kept: boolean }[]>`select c.id, c.code, c.name, c.demo, z.name as zone, l.user_id, l.username, p.data as sealed, p.user_id is not null as kept from centres c join zones z on z.id = c.zone_id left join lateral (select m.user_id, u.username from memberships m join "user" u on u.id = m.user_id where m.centre_id = c.id and m.role = 'centre_admin' and m.deleted_at is null order by m.created_at limit 1) l on true left join centre_pins p on p.user_id = l.user_id where c.status = 'active' and (not c.demo or ${all}) order by c.code limit 1000`; });
  const pre = o.prefix ?? centrePrefix(ctx.org.name, rows.map((c) => c.name)), out: { centre: string; name: string; zone: string; username: string; pin: string | null }[] = []; let renamed = 0, made = 0;
  /** The plain name first, then with the centre code, then with a number: usernames are unique across all companies. */
  const named = async (c: { code: string; name: string }, use: (u: string) => Promise<unknown>) => { const base = centreUsername(pre, c.name), code = c.code.toLowerCase().replace(/[^a-z0-9]/g, ''); for (let t = 0; ; t++) { const u = t ? `${base.slice(0, 32)}-${t === 1 && code ? code : randomInt(100, 10000)}` : base; try { await use(u); return u; } catch (e: any) { if (t > 5 || !(e instanceof AppError || /23505|duplicate key/.test(`${e?.code} ${e?.meta?.code} ${e?.message}`))) throw e; } } };
  const one = async (c: (typeof rows)[number]) => { const slip = { centre: c.code, name: c.name, zone: c.zone };
    if (!c.user_id) { const pin = newPin(); let id = ''; const username = await named(c, async (u) => { id = await createUser({ name: c.name, username: u, pin }); }); await db(ctx, async (tx) => { await tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id, role: 'centre_admin', centre_id: c.id, demo: c.demo } }); await keepPin(tx, ctx, id, 'centre_admin', pin); }); made++; return out.push({ ...slip, username, pin }); }
    let username = c.username ?? '', pin = openPin(c.user_id, c.sealed); const want = centreUsername(pre, c.name), ours = !!username && madeForCentre(username, ctx.org.name, c.code, c.name), lost = !pin && (c.kept ? !!c.sealed : ours);
    if (ours && username !== want && !username.startsWith(`${want.slice(0, 32)}-`)) { username = await named(c, (u) => db(ctx, (tx) => tx.$executeRaw`select rename_centre_login(${c.user_id}, ${u})`)); renamed++; }
    if (o.pins === 'all' || (o.pins === 'missing' && lost)) { const id = c.user_id, p = pin = newPin(); await setSecret(id, p); await db(ctx, (tx) => keepPin(tx, ctx, id, 'centre_admin', p)!); made++; }
    out.push({ ...slip, username, pin }); };
  for (let i = 0; i < rows.length; i += 4) await Promise.all(rows.slice(i, i + 4).map(one)); out.sort((a, b) => a.centre.localeCompare(b.centre));
  if (made || renamed) await db(ctx, (tx) => audit(tx, ctx, 'login.created_for_centres', 'login', null, { count: made, renamed, new_pins: o.pins })); return { slips: out, made, renamed }; }
/** Where the signed-in person belongs, for their own login details. */
export const myPlace = (ctx: Ctx) => db(ctx, async (tx) => ({ centre: ctx.centreId ? await tx.centres.findUnique({ where: { id: ctx.centreId }, select: { code: true, name: true, contact_person: true, phone: true } }) : null, zone: ctx.zoneId ? (await tx.zones.findUnique({ where: { id: ctx.zoneId } }))?.name ?? null : null }));
/** The centre tells the head office whom to call or message. */
export const saveMyContact = (ctx: Ctx, input: unknown) => { if (ctx.role !== 'centre_admin') throw new AppError('Only the login of the centre can change this.', 403); const d = z.object({ contact_person: z.string().trim().min(2, 'Enter the name').max(80), phone: Phone }).parse(input); return db(ctx, async (tx) => { await tx.$executeRaw`select save_my_contact(${d.contact_person}, ${d.phone})`; await audit(tx, ctx, 'centre.contact', 'centre', ctx.centreId); }); };
// ---- a centre's own teachers. The centre sees and changes nobody else; the database checks it again. ----
export type Teacher = { id: string; user_id: string; name: string; username: string | null; last_seen: Date | null };
export const listTeachers = (ctx: Ctx) => { need(ctx, 'teachers.manage'); return db(ctx, (tx) => tx.$queryRaw<Teacher[]>`select m.id, m.user_id, u.name, u.username, (select max("updatedAt") from session s where s."userId" = u.id) as last_seen from memberships m join "user" u on u.id = m.user_id where m.org_id = ${ctx.org.id}::uuid and m.centre_id = ${ctx.centreId}::uuid and m.role = 'centre_staff' and m.deleted_at is null order by u.name`); };
const teacher = async (ctx: Ctx, id: string) => { need(ctx, 'teachers.manage'); const m = await db(ctx, (tx) => tx.memberships.findFirst({ where: { id, org_id: ctx.org.id, centre_id: ctx.centreId ?? '', role: 'centre_staff', deleted_at: null } })); if (!m || !ctx.centreId) throw new AppError('Teacher was not found.', 404); if ((await prisma.memberships.count({ where: { user_id: m.user_id, id: { not: m.id } } })) || (await prisma.user.findUnique({ where: { id: m.user_id } }))?.super_admin) throw new AppError('This login is used in more places. Ask the head office.', 403); return m; };
export async function addTeacher(ctx: Ctx, input: unknown) { need(ctx, 'teachers.manage'); if (!ctx.centreId) throw new AppError('Open this from the login of the centre.', 403);
  const d = z.object({ name: z.string().trim().min(2, 'Enter the name').max(80), username: Username, pin: Pin }).parse(input); if ((await listTeachers(ctx)).length >= 60) throw new AppError('A centre can have at most 60 teachers.');
  const id = await createUser(d); await db(ctx, async (tx) => { await tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id, role: 'centre_staff', centre_id: ctx.centreId, demo: ctx.demo === 'only' } }); await audit(tx, ctx, 'login.created', 'login', id, { username: d.username, role: 'centre_staff' }); }); return { username: d.username, pin: d.pin }; }
export async function newTeacherPin(ctx: Ctx, id: string) { const m = await teacher(ctx, id), pin = newPin(); await setSecret(m.user_id, pin); await db(ctx, (tx) => audit(tx, ctx, 'login.pin_reset', 'login', m.user_id)); return { pin }; }
export async function removeTeacher(ctx: Ctx, id: string) { const m = await teacher(ctx, id); await db(ctx, async (tx) => { await tx.memberships.update({ where: { id }, data: { deleted_at: new Date() } }); await audit(tx, ctx, 'login.removed', 'login', m.user_id); }); await pool.query('delete from session where "userId" = $1', [m.user_id]); }
async function target(tx: Tx, ctx: Ctx, id: string) { need(ctx, 'users.manage'); const m = await tx.memberships.findFirst({ where: { id, deleted_at: null, org_id: ctx.org.id } }); if (!m) throw new AppError('Login was not found.', 404); if (m.user_id === ctx.userId) throw new AppError('Use My account to change your own login.'); if (m.role === 'owner' && ctx.role !== 'owner') throw new AppError('Only the organiser can change an organiser.', 403); return m; }
export async function resetPin(ctx: Ctx, id: string, pinIn?: string) { const pin = pinIn ? Pin.parse(pinIn) : newPin(), m = await db(ctx, async (tx) => { const m = await target(tx, ctx, id); if (!m.user_id) throw new AppError('Login was not found.'); return m; }); if ((await prisma.user.findUnique({ where: { id: m.user_id } }))?.super_admin) throw new AppError('This login cannot be reset here.', 403); await setSecret(m.user_id, pin); await db(ctx, async (tx) => { await keepPin(tx, ctx, m.user_id, m.role, pin); await audit(tx, ctx, 'login.pin_reset', 'login', m.user_id); }); return { pin }; }
export const updateLogin = (ctx: Ctx, id: string, input: unknown) => { need(ctx, 'users.manage'); const d = Scope.parse(input); return db(ctx, async (tx) => { const m = await target(tx, ctx, id); if (m.demo && d.role !== m.role) throw new AppError('A demo login keeps its role. Make a new login instead.'); await tx.memberships.update({ where: { id }, data: await scope(tx, ctx, d) }); if (!keepsPin(d.role)) await dropPin(tx, m.user_id); await audit(tx, ctx, 'login.role_changed', 'login', m.user_id, { from: m.role, to: d.role }); }); };
export async function removeLogin(ctx: Ctx, id: string) { const m = await db(ctx, async (tx) => { const m = await target(tx, ctx, id); await tx.memberships.update({ where: { id }, data: { deleted_at: new Date() } }); await dropPin(tx, m.user_id); await audit(tx, ctx, 'login.removed', 'login', m.user_id); return m; }); await pool.query('delete from session where "userId" = $1', [m.user_id]); }
