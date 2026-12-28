import { defineConfig, devices } from '@playwright/test';
// Needs the running app with demo data: pnpm seed, pnpm build, pnpm start
export default defineConfig({ testDir: 'e2e', timeout: 60_000, workers: 2, reporter: 'list', use: { baseURL: process.env.E2E_URL ?? 'http://localhost:3200', screenshot: 'only-on-failure', trace: 'retain-on-failure' }, projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } }, { name: 'phone', use: { ...devices['Pixel 7'] } }] });
