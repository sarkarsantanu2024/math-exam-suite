// Prepares a Neon database: tables, security, the restricted app login and a super admin, then writes .env.vercel for Vercel.
//   pnpm neon      asks for the Neon connection string and the web address. Safe to run again; it then only applies what is new.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parse } from 'dotenv';
import pg from 'pg';
const FILE = '.env.vercel', old: Record<string, string> = existsSync(FILE) ? parse(readFileSync(FILE)) : {};
const rl = createInterface({ input: process.stdin, output: process.stdout }), ask = async (env: string, q: string) => process.env[env] ?? (await rl.question(q)).trim();
const raw = (await ask('NEON_URL', 'Paste the Neon connection string (owner role): ')).replace(/^psql\s+/, '').replace(/^['"]|['"]$/g, '');
const appUrl = (await ask('APP_ADDRESS', `Web address of the app${old.APP_URL ? ` [${old.APP_URL}]` : ', for example https://exam.nexvoratechnologies.co.in'}: `) || old.APP_URL || '').replace(/\/+$/, ''); rl.close();
const stop = (m: string): never => { console.error(`\n${m}`); process.exit(1); };
if (!/^postgres(ql)?:\/\/[^:]+:[^@]+@/.test(raw)) stop('That is not a connection string. In Neon press Connect and copy the line that starts with postgresql://'); if (!/^https:\/\/[^/]+$/.test(appUrl)) stop('The web address must look like https://exam.nexvoratechnologies.co.in');
const owner = new URL(raw), neon = owner.hostname.endsWith('.neon.tech'); if (owner.username === 'portal_app') stop('Use the owner role (neondb_owner), not portal_app.');
owner.hostname = owner.hostname.replace('-pooler.', '.'); // migrations need the direct address
const app = new URL(owner.href); if (neon) { app.hostname = app.hostname.replace(/^([^.]+)\./, '$1-pooler.'); app.search = '?sslmode=verify-full'; }
app.username = 'portal_app'; app.password = old.DATABASE_URL ? new URL(old.DATABASE_URL).password : `Nx7_${randomBytes(24).toString('hex')}` /* Neon refuses weak passwords */;
const env = { ...process.env, DATABASE_OWNER_URL: owner.href, DATABASE_URL: app.href, APP_URL: appUrl, AUTH_SECRET: old.AUTH_SECRET ?? randomBytes(24).toString('hex') };
const c = new pg.Client(owner.href); await c.connect().catch((e) => stop(`Neon could not be reached: ${e.message}`));
try { console.log('\n1. Tables and security'); execSync('pnpm --filter @suite/core generate', { stdio: 'pipe', env }); execSync('pnpm migrate', { stdio: 'inherit', env }); } catch { await c.end(); stop('The tables could not be created. Nothing was written to .env.vercel. Read the message above.'); }
console.log('\n2. Checking the app login'); const t = new pg.Client(app.href); await t.connect().catch((e) => stop(`The app login does not work: ${e.message}`));
const { rows: [r] } = await t.query('select rolbypassrls or rolsuper as open from pg_roles where rolname = current_user'), seen = (await t.query('select 1 from organisations')).rowCount; await t.end(); if (r.open || seen) stop('The app login can see past the company walls. Do not use this database.'); console.log('   Works, and sees no company data without signing in.');
writeFileSync(FILE, `# Paste all of this into Vercel: Project, Settings, Environment Variables. Keep it secret and out of Git.\nDATABASE_URL=${app.href}\nDB_POOL=5\nAPP_URL=${appUrl}\nAUTH_SECRET=${env.AUTH_SECRET}\nMODULES=mathscan\nMATHSCAN_STORAGE=database\nOCR_URL=${old.OCR_URL ?? ''}\nOCR_TOKEN=${old.OCR_TOKEN ?? randomBytes(24).toString('hex')}\n`);
console.log('\n3. Super admin'); if ((await c.query('select 1 from "user" where super_admin')).rowCount) console.log('   Already there. For a new password see the guide.'); else execSync('pnpm superadmin superadmin', { stdio: 'inherit', env }); await c.end();
console.log(`\nDone. Write the super admin password down now, it is not shown again.\nNext: paste the contents of ${FILE} into Vercel and redeploy.`); process.exit(0);
