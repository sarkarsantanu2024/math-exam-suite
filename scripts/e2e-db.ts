// A separate database for the browser tests, so that the working database holds nothing made by tests.
//   pnpm e2e:db            makes it again from nothing and fills it
//   pnpm e2e:db -- <cmd>   runs a command against it, for example the app itself
import { execSync, spawnSync } from 'node:child_process'; import { config } from 'dotenv'; import pg from 'pg';
config({ quiet: true }); const name = 'mathexam_e2e', to = (u: string) => { const x = new URL(u); if (!/^(127\.0\.0\.1|localhost)$/.test(x.hostname)) throw new Error('The browser tests only use a local database.'); x.pathname = `/${name}`; return x.toString(); };
const env = { ...process.env, DATABASE_OWNER_URL: to(process.env.DATABASE_OWNER_URL!), DATABASE_URL: to(process.env.DATABASE_URL!), MATHSCAN_STORAGE_DIR: '.data/mathscan-e2e' }, cmd = process.argv.slice(2).filter((a) => a !== '--');
if (cmd.length) process.exit(spawnSync(cmd.join(' '), { env, stdio: 'inherit', shell: true }).status ?? 1);
const c = new pg.Client(process.env.DATABASE_OWNER_URL); await c.connect(); await c.query(`drop database if exists ${name} with (force)`); await c.query(`create database ${name}`); await c.end();
for (const s of ['migrate', 'seed']) execSync(`pnpm -s ${s}`, { env, stdio: 'inherit' });
