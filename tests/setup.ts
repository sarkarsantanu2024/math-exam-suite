// Fresh database "mathexam_test" for every run, on the same local server. The working database is never touched.
import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import pg from 'pg';
export default async function () {
  config({ quiet: true });
  const name = 'mathexam_test', to = (u: string) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString(); };
  const c = new pg.Client(process.env.DATABASE_OWNER_URL); await c.connect();
  await c.query(`drop database if exists ${name} with (force)`); await c.query(`create database ${name}`); await c.end();
  process.env.DATABASE_OWNER_URL = to(process.env.DATABASE_OWNER_URL!); process.env.DATABASE_URL = to(process.env.DATABASE_URL!);
  execSync('pnpm exec tsx scripts/migrate.ts', { env: process.env, stdio: 'pipe' });
}
