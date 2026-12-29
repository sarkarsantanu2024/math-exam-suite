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
/** The same photo with the phone turned: 1 = a quarter turn clockwise, 3 = the other way. */
export const turn = (jpg: Uint8Array, quarters: number) => new Uint8Array(execFileSync(py, ['-c', `import sys,cv2,numpy as np; a=np.rot90(cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(),np.uint8),1),-${quarters}); sys.stdout.buffer.write(cv2.imencode('.jpg',a)[1].tobytes())`], { input: jpg, maxBuffer: 5e7 }));
/** Paints over parts of a picture, as a staple, a cut or a binding would hide them. Each box: x, y, width, height as shares of the picture. */
export const hide = (jpg: Uint8Array, boxes: number[][]) => new Uint8Array(execFileSync(py, ['-c', `import sys,json,cv2,numpy as np; a=cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(),np.uint8),1); H,W=a.shape[:2]\nfor x,y,w,h in json.loads(sys.argv[1]): a[int(y*H):int((y+h)*H),int(x*W):int((x+w)*W)]=(96,120,140)\nsys.stdout.buffer.write(cv2.imencode('.jpg',a)[1].tobytes())`, JSON.stringify(boxes)], { input: jpg, maxBuffer: 5e7 }));
