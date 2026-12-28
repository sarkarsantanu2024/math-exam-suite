import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

// Migrations run as the owner role over the direct connection. The app never uses this URL.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_OWNER_URL ?? 'postgresql://unset' },
});
