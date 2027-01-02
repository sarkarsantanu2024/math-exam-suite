import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { database } from './db';
import type { OcrProvider, PaperTable, Reading, Region, Storage } from '../types';

export function diskStorage(root: string): Storage {
  const at = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error('bad storage key');
    return p;
  };
  return {
    async put(k, d) { const p = at(k); await mkdir(path.dirname(p), { recursive: true }); await writeFile(p, d); },
    async get(k) { return new Uint8Array(await readFile(at(k))); },
    async delete(k) { await rm(at(k), { force: true }); },
  };
}

/** Pictures in the database. For hosts without a permanent disk, such as Vercel. Every key starts with the tenant id. */
export function databaseStorage(pool: pg.Pool): Storage {
  const run = database(pool), of = (key: string) => key.slice(0, key.indexOf('/'));
  return {
    put: (k, d) => run(of(k), async (tx) => { await tx.q('insert into mathscan.files(key, tenant_id, data) values ($1,$2,$3) on conflict (key) do update set data=excluded.data', [k, of(k), Buffer.from(d)]); }),
    get: (k) => run(of(k), async (tx) => { const r = await tx.one<{ data: Buffer }>('select data from mathscan.files where key=$1', [k]); if (!r) throw new Error('picture is missing'); return new Uint8Array(r.data); }),
    delete: (k) => run(of(k), async (tx) => { await tx.q('delete from mathscan.files where key=$1', [k]); }),
  };
}

/** A problem with the picture itself (retrying cannot help), as opposed to a service outage. */
export class PageProblem extends Error { constructor(public code: string, message: string, /** the copy that is already there */ public sheet?: string) { super(message); } }

export function httpOcr(url: string, token: string, timeoutMs = 60_000): OcrProvider {
  async function call(p: string, file: Uint8Array, fields: Record<string, string> = {}) {
    const f = new FormData(); f.set('file', new Blob([file as BlobPart]), 'page');
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    const r = await fetch(url + p, { method: 'POST', body: f, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs) });
    const j: any = await r.json().catch(() => null);
    if (r.status === 422 && j?.error) throw new PageProblem(j.error.code, j.error.message);
    if (!r.ok) throw new Error(`Reading service answered ${r.status}`);
    return j;
  }
  const img = (b: string) => new Uint8Array(Buffer.from(b, 'base64'));
  return {
    async health() {
      try { const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2500) }); const j: any = await r.json(); return { ok: r.ok, detail: j.model_version }; }
      catch { return { ok: false, detail: 'not reachable' }; }
    },
    async details(image) { const j = await call('/v1/details', image); return { labels: j.labels, fields: j.fields, texts: j.texts, image: img(j.image), small: img(j.small) }; },
    async locate(image) { const j = await call('/v1/locate', image); return { qr: j.qr, sharpness: j.sharpness, corners: j.corners ?? 4, image: img(j.image), small: img(j.small) }; },
    async paper(image) { const j = await call('/v1/paper', image); return { image: img(j.image), small: img(j.small), width: j.width, height: j.height, tables: j.tables as PaperTable[] }; },
    async read(flat, regions: Region[], corners = 4) { return (await call('/v1/read', flat, { regions: JSON.stringify(regions), corners: String(corners) })).answers as Reading[]; },
  };
}
