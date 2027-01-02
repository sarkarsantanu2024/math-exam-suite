import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { contextsFor, createChampionship, createOrg, db, lookups, pool, type Ctx, type Role } from '@suite/core';
export async function user(name = 'User') { const id = randomUUID(); await pool.query('insert into "user"(id, name, email) values ($1,$2,$3)', [id, name, `${id}@test.local`]); return { id, name }; }
export async function world(name = 'Org') {
  const u = await user('Owner'), owner = await createOrg(u, { name: `${name} ${randomUUID().slice(0, 6)}` }), h = await createChampionship(owner, { name: 'Cup', year: 2026 }), look = await lookups(owner, h.id);
  const zone = (i: number) => look.zones[i]!.id, [s1, s2] = look.shifts.map((s) => s.id) as [string, string];
  const [c1, c2] = await db(owner, async (tx) => [await tx.centres.create({ data: { org_id: owner.org.id, code: '036', name: 'Alpha', zone_id: zone(0) } }), await tx.centres.create({ data: { org_id: owner.org.id, code: '040', name: 'Beta', zone_id: zone(1) } })]);
  const level = (code: string) => look.levels.find((l) => l.code === code)!.id;
  const member = async (role: Role, scope: { zone_id?: string; centre_id?: string; shift_ids?: string[] } = {}): Promise<Ctx> => { const m = await user(role); await db(owner, (tx) => tx.memberships.create({ data: { org_id: owner.org.id, user_id: m.id, role, ...scope } })); return (await contextsFor(m))[0]!; };
  const sql = async (q: string) => { const c = new pg.Client(process.env.DATABASE_OWNER_URL); await c.connect(); try { return (await c.query(q)).rows; } finally { await c.end(); } };
  return { sql, owner, h: h.id, look, zone, s1, s2, c1: c1!.id, c2: c2!.id, level, member };
}
