// Applies portal migrations (Prisma) then MathScan migrations (own schema), and gives the app role its login.
import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import pg from 'pg';
config({ quiet: true });
const owner = process.env.DATABASE_OWNER_URL!, app = new URL(process.env.DATABASE_URL!);

execSync('pnpm --filter @suite/core exec prisma migrate deploy', { stdio: 'inherit' });
const c = new pg.Client(owner);
await c.connect();
await c.query(`alter role portal_app login password ${c.escapeLiteral(decodeURIComponent(app.password))}`);
await c.query(`alter role portal_app set timezone = 'UTC'`); // times are stored in UTC everywhere
await c.end();
try {
  const { migrateMathScan } = await import('@nexvora/mathscan/migrate');
  console.log('MathScan migrations applied:', await migrateMathScan(owner, 'portal_app'));
} catch (e: any) {
  if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  console.log('MathScan is not installed, skipped.');
}
