import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** Applies pending migrations as the owner role and grants the app role access. Safe to run repeatedly. */
export async function migrateMathScan(ownerUrl: string, appRole: string, dir = path.join(import.meta.dirname, '../../migrations')) {
  const c = new pg.Client(ownerUrl); await c.connect(); const done: string[] = [];
  try {
    await c.query(`create schema if not exists mathscan; create table if not exists mathscan._migrations (name text primary key, sha text not null, applied_at timestamptz not null default now())`);
    const have = new Map((await c.query('select name, sha from mathscan._migrations')).rows.map((r) => [r.name, r.sha]));
    for (const f of (await readdir(dir)).filter((x) => /^\d+.*\.sql$/.test(x)).sort()) {
      const sql = (await readFile(path.join(dir, f), 'utf8')).replaceAll('\r\n', '\n'), sha = createHash('sha256').update(sql).digest('hex');
      if (have.has(f)) { if (have.get(f) !== sha) throw new Error(`Migration ${f} was changed after it was applied.`); continue; }
      await c.query('begin'); await c.query(sql); await c.query('insert into mathscan._migrations(name, sha) values ($1,$2)', [f, sha]); await c.query('commit'); done.push(f);
    }
    const role = c.escapeIdentifier(appRole);
    await c.query(`grant usage on schema mathscan to ${role}; grant select, insert, update, delete on all tables in schema mathscan to ${role}; grant execute on all functions in schema mathscan to ${role};
      revoke all on mathscan._migrations from ${role}; revoke update, delete on mathscan.events from ${role}`);
  } finally { await c.end(); }
  return done;
}
