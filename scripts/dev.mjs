// Starts everything on this computer: PostgreSQL, the sheet reader and the portal. Ctrl+C stops what it started.
//   pnpm dev      while changing code          pnpm start    the built app (run "pnpm build" first)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { config } from 'dotenv';
import { PG, startPg } from './pg.mjs';
config({ quiet: true }); process.env.TZ = 'UTC'; // like a cloud server; screens show Indian time
const prod = process.argv.includes('--prod'), port = new URL(process.env.APP_URL ?? 'http://localhost:3200').port || '3200', win = process.platform === 'win32', kids = [];
const open = (p) => new Promise((ok) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
const run = (cmd, args, cwd, env = {}) => { const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' }); c.on('exit', (n) => { if (n) console.error(`${path.basename(cmd)} stopped (${n})`); }); kids.push(c); };
const pg = (await open(PG.port)) ? null : await startPg(); console.log(`Database  127.0.0.1:${PG.port}`);
const ocr = path.resolve('packages/mathscan/ocr-service'), py = [`${ocr}/.venv/Scripts/python.exe`, `${ocr}/.venv/bin/python`].find(existsSync), on = (process.env.MODULES ?? '').includes('mathscan');
if (on && process.env.OCR_URL) { const p = new URL(process.env.OCR_URL).port; if (!py) console.warn('Sheet reader is not installed. Run "pnpm setup".'); else if (!(await open(p))) run(py, ['-m', 'uvicorn', 'app.main:app', '--port', p, '--log-level', 'warning', '--timeout-keep-alive', '75'], ocr); }
run(process.execPath, [path.resolve('apps/portal/node_modules/next/dist/bin/next'), prod ? 'start' : 'dev', '-p', port], path.resolve('apps/portal')); console.log(`Portal    http://localhost:${port}`);
const stop = async () => { for (const k of kids) { if (win && k.pid) spawnSync('taskkill', ['/pid', String(k.pid), '/t', '/f'], { stdio: 'ignore' }); else k.kill(); } await pg?.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop); setInterval(() => {}, 1 << 30);
