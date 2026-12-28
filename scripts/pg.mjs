// Local PostgreSQL without Docker. Data lives in .data/pg. Usage: node scripts/pg.mjs   (Ctrl+C stops it)
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PG = { port: Number(process.env.PG_PORT ?? 54390), user: 'postgres', password: 'local-owner', db: 'mathexam' };
export async function startPg() {
  const dir = fileURLToPath(new URL('../.data/pg', import.meta.url));
  const pg = new EmbeddedPostgres({ databaseDir: dir, port: PG.port, user: PG.user, password: PG.password, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'], onLog: () => {} });
  if (!existsSync(dir + '/PG_VERSION')) await pg.initialise();
  await pg.start();
  const c = pg.getPgClient(); await c.connect();
  const { rowCount } = await c.query('select 1 from pg_database where datname=$1', [PG.db]);
  if (!rowCount) await c.query(`create database ${PG.db}`);
  await c.end();
  return pg;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pg = await startPg();
  console.log(`PostgreSQL ready on 127.0.0.1:${PG.port}`);
  const stop = async () => { await pg.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  setInterval(() => {}, 1 << 30);
}
