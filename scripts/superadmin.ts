// Creates or resets the platform super admin. Uses the owner database role on purpose: the app itself cannot grant this.
// Usage: pnpm superadmin <username> [password]     Without a password a strong one is generated and printed once.
import { randomBytes, randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import pg from 'pg';
config({ quiet: true });
const { auth, pool } = await import('@suite/core');
const [username = 'superadmin', given] = process.argv.slice(2), password = given ?? randomBytes(9).toString('base64url');
if (password.length < 10) { console.error('The super admin password needs at least 10 characters.'); process.exit(1); }
const hash = await (await auth.$context).password.hash(password), c = new pg.Client(process.env.DATABASE_OWNER_URL); await c.connect();
const { rows: [u] } = await c.query(`insert into "user"(id, name, email, username, super_admin) values ($1, 'Super admin', $1 || '@login.local', $2, true) on conflict (username) do update set super_admin = true returning id`, [randomUUID(), username.toLowerCase()]);
await c.query(`delete from account where "userId" = $1`, [u.id]); await c.query(`insert into account(id, "accountId", "providerId", "userId", password) values ($1, $2, 'credential', $2, $3)`, [randomUUID(), u.id, hash]); await c.query('delete from session where "userId" = $1', [u.id]);
await c.end(); await pool.end(); console.log(`Super admin ready.\n  username: ${username}\n  password: ${password}`);
