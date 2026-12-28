import { defineConfig } from 'vitest/config';
export default defineConfig({ resolve: { alias: { '@suite/mathscan-portal': new URL('./packages/mathscan-portal/src/index.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1') } }, test: { include: ['tests/**/*.test.ts'], env: { TZ: 'UTC' }, globalSetup: ['tests/setup.ts'], testTimeout: 30_000, hookTimeout: 40_000 } });
