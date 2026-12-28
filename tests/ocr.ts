import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Region } from '@nexvora/mathscan';
const dir = path.resolve('packages/mathscan/ocr-service'), py = [`${dir}/.venv/Scripts/python.exe`, `${dir}/.venv/bin/python`].find(existsSync)!;
export async function startOcr(port: number, token: string): Promise<ChildProcess> {
  const p = spawn(py, ['-m', 'uvicorn', 'app.main:app', '--port', String(port), '--log-level', 'warning', '--timeout-keep-alive', '75'], { cwd: dir, env: { ...process.env, OCR_TOKEN: token }, stdio: ['ignore', 'inherit', 'inherit'] });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return p; } catch {} await new Promise((r) => setTimeout(r, 400)); }
  p.kill(); throw new Error('OCR service did not start');
}
export function fill(pdf: Uint8Array, regions: Region[], pages: { index: number; page: number; answers: Record<string, string> }[], mode: 'photo' | 'scan', seed = 1): Uint8Array[] {
  const out = mkdtempSync(path.join(tmpdir(), 'mathscan-')); writeFileSync(`${out}/in.pdf`, pdf);
  execFileSync(py, [`${dir}/tests/fill_sheets.py`], { input: JSON.stringify({ pdf: `${out}/in.pdf`, out, regions, pages, mode, seed }) });
  return pages.map((p) => new Uint8Array(readFileSync(`${out}/${p.index}.jpg`)));
}
