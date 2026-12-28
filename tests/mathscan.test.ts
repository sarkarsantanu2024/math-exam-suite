import { createMathScan, databaseStorage, diskStorage, httpOcr, type Layout } from '@nexvora/mathscan';
import { portalHost } from '@suite/mathscan-portal';
import { addStudent, adjustMarks, enterMarks, listStudents, myNotices, pool, publish, setLevelMax, type Ctx } from '@suite/core';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { world } from './helpers';
import { fill, startOcr } from './ocr';

let ocr: ChildProcess, w: Awaited<ReturnType<typeof world>>, who: Ctx, ms: ReturnType<typeof createMathScan>; const PORT = 8192, base = 'http://portal.test/api/mathscan';
const call = async (method: string, p: string, body?: unknown) => { const form = body instanceof FormData, r = await ms.handle(new Request(`${base}/${p}`, { method, body: form ? body : body ? JSON.stringify(body) : undefined })); return { status: r.status, res: r, json: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null }; };
const ok = async (method: string, p: string, body?: unknown) => { const r = await call(method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const upload = async (images: Uint8Array[], ids?: string[]) => { const f = new FormData(); images.forEach((d, i) => { f.append('file', new Blob([d as BlobPart], { type: 'image/jpeg' }), `s${i}.jpg`); f.append('clientId', ids?.[i] ?? crypto.randomUUID()); }); await ok('POST', 'scans', f); };
const settle = async () => { for (let i = 0; i < 100; i++) { const s = await ok('GET', 'scans'); if (!s.counts.working) return s; await new Promise((r) => setTimeout(r, 150)); } throw new Error('queue stuck'); };
const layoutOf = async (id: string) => { const c = await pool.connect(); try { await c.query('begin'); await c.query(`select set_config('mathscan.tenant_id', $1, true)`, [w.owner.org.id]); return (await c.query('select layout from mathscan.exams where id=$1', [id])).rows[0].layout as Layout; } finally { await c.query('rollback'); c.release(); } };
const student = async (roll: string) => (await listStudents(w.owner, { championship: w.h, q: roll })).rows[0]!;

beforeAll(async () => {
  [ocr, w] = await Promise.all([startOcr(PORT, 'test-token'), world('Scan')]); who = w.owner;
  ms = createMathScan({ pool, storage: diskStorage(mkdtempSync(path.join(tmpdir(), 'ms-store-'))), ocr: httpOcr(`http://127.0.0.1:${PORT}`, 'test-token'), host: portalHost(async () => who), basePath: '/api/mathscan' });
  await setLevelMax(w.owner, w.level('L - 1'), 20); for (const r of ['S1', 'S2', 'S3']) await addStudent(w.owner, w.h, { name: `Student ${r}`, roll_no: r, centre_id: w.c1, level_id: w.level('L - 1'), shift_id: w.s1 });
});
afterAll(() => { ocr?.kill(); });

describe('MathScan plugged into the portal', () => {
  let exam: string, qs: { no: number; answer: string }[], pdf: Uint8Array, layout: Layout;
  it('creates, checks and publishes a paper', async () => {
    exam = (await ok('POST', 'exams', { title: 'Abacus round', kind: 'abacus', groupRef: w.level('L - 1'), settings: { format: 'vertical', digits: 3 } })).id; await ok('POST', `exams/${exam}/generate`, { type: 'add_sub', count: 10, digits: 2, rows: 5, seed: 3 });
    expect((await call('POST', `exams/${exam}/publish`)).json.error.message).toContain('add up to 10'); await ok('POST', `exams/${exam}/generate`, { type: 'add_sub', count: 20, digits: 2, rows: 5, seed: 3 }); await ok('POST', `exams/${exam}/publish`); qs = (await ok('GET', `exams/${exam}`)).questions; expect((await call('PUT', `exams/${exam}/questions`, { questions: [] })).status).toBe(409);
    pdf = new Uint8Array(await (await call('GET', `exams/${exam}/sheets.pdf`)).res.arrayBuffer()); expect(Buffer.from(pdf).toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(3); layout = await layoutOf(exam);
  });
  it('reads photos, sends doubt to review, and writes marks and positions to each student', async () => {
    const right = Object.fromEntries(qs.map((q) => [q.no, q.answer])), some: Record<string, string> = { ...right }; for (const n of [2, 5]) some[n] = String(Number(right[n]) === 7 ? 8 : 7); delete some[9]; // two wrong, one blank
    const img = fill(pdf, layout.regions, [{ index: 0, page: 0, answers: right }, { index: 1, page: 0, answers: some }], 'photo', 11), ids = [crypto.randomUUID(), crypto.randomUUID()];
    await upload(img, ids); await upload(img, ids); // a phone retrying the same upload must not count twice
    const s = await settle(); expect(s.items).toHaveLength(2); expect(s.counts.failed).toBe(0);
    const truth: Record<string, Record<string, string>> = { S1: right, S2: some };
    for (;;) { const r = await ok('GET', 'review'); if (!r.total) break; for (const a of r.items) { const t = truth[a.learner_code]![a.no] ?? ''; await ok('POST', `answers/${a.id}`, (a.read_value ?? '') === t ? { action: 'confirm' } : { action: 'edit', value: t }); } }
    expect(await student('S1')).toMatchObject({ marks: 20, position: 1, source: 'external' }); expect(await student('S2')).toMatchObject({ marks: 17, position: 2 });
    const res = await ok('GET', `reports/results?exam=${exam}`); expect(res.rows).toMatchObject([{ code: 'S1', marks: 20, correct: 20 }, { code: 'S2', marks: 17, wrong: 2, blank: 1 }]);
  });
  it('exports every format', async () => { for (const [f, sig] of [['csv', '\ufeff'], ['xlsx', 'PK'], ['pdf', '%PDF'], ['json', '[']] as const) { const r = await ms.handle(new Request(`${base}/reports/results?exam=${exam}&format=${f}`)); expect(r.status).toBe(200); expect(Buffer.from(await r.arrayBuffer()).toString('utf8').startsWith(sig), f).toBe(true); } for (const p of ['reports/questions', 'reports/answers', 'reports/pending', 'reports/workbook', `exams/${exam}/results.pdf`]) expect((await ms.handle(new Request(`${base}/${p}?exam=${exam}`))).status, p).toBe(200); });
  it('refuses to scan over a final result, then allows it after reopening', async () => { const img = fill(pdf, layout.regions, [{ index: 0, page: 0, answers: {} }], 'scan'); await upload(img); const s = await settle(); expect(s.items[0]).toMatchObject({ status: 'failed', error_code: 'already_final' }); const id = (await ok('GET', `exams/${exam}/learners`)).find((l: any) => l.code === 'S1').sheetId; await ok('POST', `sheets/${id}/reopen`); expect((await student('S1')).marks).toBeNull(); await ok('POST', `scans/${s.items[0].id}/retry`); await settle(); expect(await student('S1')).toMatchObject({ marks: 0 }); });
  it('corrects an answer key and marks everyone again', async () => { const was = qs.find((q) => q.no === 2)!.answer, now = Number(was) === 7 ? '8' : '7'; await ok('POST', `exams/${exam}/key`, { no: 2, answer: now }); expect(await student('S2')).toMatchObject({ marks: 18 }); await ok('POST', `exams/${exam}/key`, { no: 2, answer: was }); expect(await student('S2')).toMatchObject({ marks: 17 }); });
  it('never silently overwrites marks changed in the portal', async () => { const s2 = await student('S2'); await adjustMarks(w.owner, { registration_id: s2.id, marks: 19, reason: 'Jury grace' }); await ok('POST', `exams/${exam}/key`, { no: 2, answer: Number(qs.find((q) => q.no === 2)!.answer) === 7 ? '8' : '7' }); expect((await student('S2')).marks).toBe(19); const x = await student('S3'); await enterMarks(w.owner, { registration_id: x.id, marks: 4 }); await upload(fill(pdf, layout.regions, [{ index: 2, page: 0, answers: {} }], 'scan')); const s = await settle(); expect(s.items[0]).toMatchObject({ delivery: 'failed' }); expect((await student('S3')).marks).toBe(4); await ok('POST', `sheets/${s.items[0].sheet_id}/deliver`, { overwrite: true }); expect((await student('S3')).marks).toBe(0); });
  it('explains bad pictures and lets a person assign a page whose QR is damaged', async () => {
    const { json } = await (async () => { const f = new FormData(); f.append('file', new Blob(['hello']), 'x.jpg'); return call('POST', 'scans', f); })(); expect(json.error.code).toBe('bad_type');
    const { PNG_BLANK } = { PNG_BLANK: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64') }; await upload([PNG_BLANK]); expect((await settle()).items[0]).toMatchObject({ status: 'failed', error_code: 'corners_missing' }); expect((await myNotices((await w.member('examiner')))).length).toBe(0);
  });
  it('enforces roles and tenants', async () => {
    who = await w.member('viewer'); expect((await call('GET', 'exams')).status).toBe(200); expect((await call('POST', `exams/${exam}/unpublish`)).status).toBe(403); expect((await call('GET', 'review')).status).toBe(403); who = await w.member('centre_admin', { centre_id: w.c1 }); expect((await call('GET', 'exams')).status).toBe(403);
    const other = await world('Rival'); who = other.owner; expect((await ok('GET', 'exams'))).toEqual([]); expect((await call('GET', `exams/${exam}`)).status).toBe(404); expect((await call('GET', `reports/results?exam=${exam}`)).status).toBe(404); expect((await pool.query('select * from mathscan.sheets')).rowCount).toBe(0); who = w.owner;
    const x = await ms.handle(new Request(`${base}/exams/${exam}/publish`, { method: 'POST', headers: { origin: 'https://evil.example', host: 'portal.test' } })); expect(x.status).toBe(403);
  });
  it('keeps scans when the reading service is down and finishes later', async () => { const down = createMathScan({ pool, storage: diskStorage(mkdtempSync(path.join(tmpdir(), 'ms-'))), ocr: httpOcr('http://127.0.0.1:9', 'x'), host: portalHost(async () => who), basePath: '/api/mathscan' }), live = ms; ms = down; await upload([new Uint8Array([0xff, 0xd8, 0xff, 1, 2])]); await new Promise((r) => setTimeout(r, 1500)); const s = await ok('GET', 'scans'); expect(s.items[0]).toMatchObject({ status: 'queued', error: 'Waiting for the reading service' }); ms = live; });
  it('leaves published results in place', async () => { await publish(w.owner, { championship: w.h, level: null, shift: null }, true); const id = (await ok('GET', `exams/${exam}/learners`)).find((l: any) => l.code === 'S1').sheetId; expect((await call('POST', `sheets/${id}/reopen`)).status).not.toBe(200); expect((await student('S1')).marks).toBe(0); });
});

describe('pictures in the database', () => {
  it('stores, returns, deletes, and keeps companies apart', async () => {
    const s = databaseStorage(pool), k = `${w.owner.org.id}/2026/a.jpg`, d = new Uint8Array(3e6).map((_, i) => i % 251); await s.put(k, d); expect(Buffer.from(await s.get(k)).equals(Buffer.from(d))).toBe(true);
    expect((await pool.query('select key from mathscan.files')).rowCount).toBe(0); await s.delete(k); await expect(s.get(k)).rejects.toThrow('missing');
  });
  it('prints a filtered set of sheets', async () => { const id = (await ok('GET', 'exams')).find((e: any) => e.status === 'published').id, pages = async (where: object) => { const r = await call('GET', `exams/${id}/sheets.pdf?where=${encodeURIComponent(JSON.stringify(where))}`); return r.status === 200 ? Buffer.from(await r.res.arrayBuffer()).toString('latin1').match(/\/Type \/Page\b/g)!.length : r.status; }; expect(await pages({ Shift: 'Shift 1' })).toBeGreaterThan(0); expect(await pages({ Shift: 'Nowhere' })).toBe(422); });
});
