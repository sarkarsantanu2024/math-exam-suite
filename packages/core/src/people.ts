import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { auth } from './auth';
import { AppError, audit, db, dbUser, need, pool, prisma, rateLimit, type Ctx, type Tx } from './db';
import { ADMINS, notify } from './notify';
import { can, ROLES, type Role } from './permissions';
import { createOrg } from './setup';
import { suggestUsername } from './username';

/** Never handed out by newPin(). */
const OBVIOUS = new Set(['1234', '4321', '2580', '1212', '1122', '2000', '6969', ...Array.from({ length: 10 }, (_, d) => String(d).repeat(4))]);
export const Pin = z.string().regex(/^\d{4}$/, 'The PIN is 4 digits'); // people may choose any 4 digits, easy ones too
export const Phone = z.string().transform((p) => p.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')).pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10 digit mobile number'));
const Username = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9._-]{2,29}$/, 'Username: 3 to 30 letters or numbers, starting with a letter');
const newPin = () => { for (;;) { const p = String(randomInt(10000)).padStart(4, '0'); if (!OBVIOUS.has(p)) return p; } };

/** user + credential in one step, without opening a session for them. */
async function createUser(d: { name: string; username?: string; phone?: string; pin: string }) {
  const id = randomUUID(), hash = await (await auth.$context).password.hash(d.pin), c = await pool.connect();
  try { await c.query('begin');
    await c.query('insert into "user"(id, name, email, username, phone) values ($1,$2,$3,$4,$5)', [id, d.name, `${id}@login.local`, d.username ?? null, d.phone ?? null]);
    await c.query(`insert into account(id, "accountId", "providerId", "userId", password) values ($1,$2,'credential',$2,$3)`, [randomUUID(), id, hash]); await c.query('commit'); return id;
  } catch (e: any) { await c.query('rollback'); if (e.code === '23505') throw new AppError(/phone/.test(String(e.constraint)) ? 'This phone number already has an account. Sign in instead.' : `Username ${d.username} is taken. Try ${d.username!.slice(0, 26)}${randomInt(10, 1000)}, or choose another.`); throw e; } finally { c.release(); }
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
  await prisma.$executeRaw`select clear_rate_limit(${key})`; return { super: !!u.super_admin };
}
async function setSecret(userId: string, secret: string, keepSession?: string) {
  const hash = await (await auth.$context).password.hash(secret); await pool.query(`update account set password = $2, "updatedAt" = now() where "userId" = $1 and "providerId" = 'credential'`, [userId, hash]);
  await pool.query('delete from session where "userId" = $1 and token is distinct from $2', [userId, keepSession ?? null]); await prisma.$executeRaw`select clear_rate_limit(${`login:${userId}`})`;
}
export async function changeOwnPin(user: { id: string; super: boolean }, sessionToken: string, current: string, next: string) {
  const secret = user.super ? z.string().min(10, 'Use at least 10 characters').max(100).parse(next) : Pin.parse(next); await rateLimit(`change:${user.id}`, 5, 900);
  const { rows: [a] } = await pool.query(`select password from account where "userId" = $1 and "providerId" = 'credential'`, [user.id]); if (!(await (await auth.$context).password.verify({ hash: a.password, password: current }))) throw new AppError('The current PIN is not right.');
  await setSecret(user.id, secret, sessionToken);
}
export const setContact = async (userId: string, email: string) => { const e = z.union([z.email('Enter a valid email'), z.literal('')]).parse(email.trim()); await pool.query('update "user" set contact_email = $2 where id = $1', [userId, e || null]); };

// ---- logins an organiser makes for centres, staff and examiners ----
const optId = z.union([z.uuid(), z.literal('')]).optional().transform((v) => v || null);
const Scope = z.object({ role: z.enum(Object.keys(ROLES) as [Role]), zone_id: optId, centre_id: optId, shift_ids: z.array(z.uuid()).default([]) });
async function scope(tx: Tx, ctx: Ctx, d: z.infer<typeof Scope>) {
  if (!can(ctx.role, 'users.manage')) { need(ctx, 'staff.manage'); if (d.role !== 'centre_staff') throw new AppError('A centre can only make staff logins.', 403); d.centre_id = ctx.centreId; }
  if (d.role === 'owner' && ctx.role !== 'owner') throw new AppError('Only the organiser can add another organiser.', 403);
  if (d.role === 'zone_coordinator' && !(d.zone_id && (await tx.zones.findUnique({ where: { id: d.zone_id } })))) throw new AppError('Choose the zone for this person.');
  const centre = d.role === 'centre_admin' || d.role === 'centre_staff'; if (centre && !(d.centre_id && (await tx.centres.findUnique({ where: { id: d.centre_id } })))) throw new AppError('Choose the centre for this login.');
  return { role: d.role, zone_id: d.role === 'zone_coordinator' ? d.zone_id : null, centre_id: centre ? d.centre_id : null, shift_ids: d.role === 'examiner' ? d.shift_ids : [] };
}
export type Login = { id: string; user_id: string; role: Role; zone_id: string | null; centre_id: string | null; shift_ids: string[]; name: string; username: string | null; phone: string | null; zone: string | null; centre: string | null; last_seen: Date | null };
export const listLogins = (ctx: Ctx) => { need(ctx, 'staff.manage'); return db(ctx, (tx) => tx.$queryRaw<Login[]>`select m.id, m.user_id, m.role, m.zone_id, m.centre_id, m.shift_ids, u.name, u.username, u.phone, z.name as zone, c.code || ' ' || c.name as centre, (select max("updatedAt") from session s where s."userId" = u.id) as last_seen
  from memberships m join "user" u on u.id = m.user_id left join zones z on z.id = m.zone_id left join centres c on c.id = m.centre_id where m.org_id = ${ctx.org.id}::uuid and m.deleted_at is null and (${can(ctx.role, 'users.manage')} or (m.role = 'centre_staff' and m.centre_id = ${ctx.centreId}::uuid)) order by array_position(array['owner','admin','examiner','zone_coordinator','viewer','centre_admin','centre_staff'], m.role), c.code, u.name`); };
export async function createLogin(ctx: Ctx, input: unknown) { need(ctx, 'staff.manage');
  const d = Scope.extend({ name: z.string().trim().min(2, 'Enter the name').max(80), username: Username, pin: Pin }).parse(input), s = await db(ctx, (tx) => scope(tx, ctx, d)), id = await createUser(d);
  await db(ctx, async (tx) => { await tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id, ...s } }); await audit(tx, ctx, 'login.created', 'login', id, { username: d.username, role: d.role }); if (!can(ctx.role, 'users.manage')) await notify(tx, ctx, { to: ADMINS, kind: 'login', title: 'Centre staff login added', body: `${ctx.userName} added ${d.name} (${d.username}).`, href: '/people' }); }); return { username: d.username, pin: d.pin }; }
/** One login for every active centre that has none. PINs are shown once and stored only as hashes. */
export async function createCentreLogins(ctx: Ctx) { need(ctx, 'users.manage');
  const centres = await db(ctx, (tx) => tx.$queryRaw<{ id: string; code: string; name: string; zone: string }[]>`select c.id, c.code, c.name, z.name as zone from centres c join zones z on z.id = c.zone_id where c.status = 'active' and not exists (select 1 from memberships m where m.centre_id = c.id and m.role = 'centre_admin' and m.deleted_at is null) order by c.code limit 400`);
  const words = ctx.org.name.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean), pre = (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? 'org')).slice(0, 5).padEnd(2, 'x'), out: { centre: string; name: string; zone: string; username: string; pin: string }[] = [];
  for (let i = 0; i < centres.length; i += 4) out.push(...await Promise.all(centres.slice(i, i + 4).map(async (c) => { const code = c.code.toLowerCase().replace(/[^a-z0-9]/g, ''), pin = newPin(); let username = `${pre}${code}`, id: string | null = null;
    for (let t = 0; !id; t++) try { id = await createUser({ name: c.name, username, pin }); } catch (e) { if (!(e instanceof AppError) || t > 4) throw e; username = `${pre}${code}-${randomInt(100, 1000)}`; }
    await db(ctx, (tx) => tx.memberships.create({ data: { org_id: ctx.org.id, user_id: id!, role: 'centre_admin', centre_id: c.id } })); return { centre: c.code, name: c.name, zone: c.zone, username, pin }; })));
  if (out.length) await db(ctx, (tx) => audit(tx, ctx, 'login.created_for_centres', 'login', null, { count: out.length })); return out; }
async function target(tx: Tx, ctx: Ctx, id: string) { need(ctx, 'staff.manage'); const m = await tx.memberships.findFirst({ where: { id, deleted_at: null, org_id: ctx.org.id } }); if (!m || (!can(ctx.role, 'users.manage') && !(m.role === 'centre_staff' && m.centre_id === ctx.centreId))) throw new AppError('Login was not found.', 404); if (m.user_id === ctx.userId) throw new AppError('Use My account to change your own login.'); if (m.role === 'owner' && ctx.role !== 'owner') throw new AppError('Only the organiser can change an organiser.', 403); return m; }
export async function resetPin(ctx: Ctx, id: string, pinIn?: string) { const pin = pinIn ? Pin.parse(pinIn) : newPin(), m = await db(ctx, async (tx) => { const m = await target(tx, ctx, id); if (!m.user_id) throw new AppError('Login was not found.'); return m; }); if ((await prisma.user.findUnique({ where: { id: m.user_id } }))?.super_admin) throw new AppError('This login cannot be reset here.', 403); await setSecret(m.user_id, pin); await db(ctx, (tx) => audit(tx, ctx, 'login.pin_reset', 'login', m.user_id)); return { pin }; }
export const updateLogin = (ctx: Ctx, id: string, input: unknown) => { need(ctx, 'users.manage'); const d = Scope.parse(input); return db(ctx, async (tx) => { const m = await target(tx, ctx, id); await tx.memberships.update({ where: { id }, data: await scope(tx, ctx, d) }); await audit(tx, ctx, 'login.role_changed', 'login', m.user_id, { from: m.role, to: d.role }); }); };
export async function removeLogin(ctx: Ctx, id: string) { const m = await db(ctx, async (tx) => { const m = await target(tx, ctx, id); await tx.memberships.update({ where: { id }, data: { deleted_at: new Date() } }); await audit(tx, ctx, 'login.removed', 'login', m.user_id); return m; }); await pool.query('delete from session where "userId" = $1', [m.user_id]); }
