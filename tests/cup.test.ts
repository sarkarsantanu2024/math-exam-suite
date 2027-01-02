import { createMathScan, diskStorage, httpOcr } from '@nexvora/mathscan';
import { portalHost } from '@suite/mathscan-portal';
import { addStudent, listStudents, pool, publish, setLevelMax, type Ctx } from '@suite/core';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { world } from './helpers';
import { coverPage, ownPaper, right, startOcr, sums } from './ocr';

let ocr: ChildProcess, w: Awaited<ReturnType<typeof world>>, who: Ctx, ms: ReturnType<typeof createMathScan>, teacher: Ctx; const PORT = 8195, base = 'http://portal.test/api/mathscan', id = () => crypto.randomUUID();
const call = async (method: string, p: string, body?: unknown) => { const form = body instanceof FormData, r = await ms.handle(new Request(`${base}/${p}`, { method, body: form ? body : body ? JSON.stringify(body) : undefined })); return { status: r.status, json: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null }; };
const ok = async (method: string, p: string, body?: unknown) => { const r = await call(method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const cover = async (img: Uint8Array, batch: string, retake = false) => { const f = new FormData(); f.append('file', new Blob([img as BlobPart], { type: 'image/jpeg' }), 'd.jpg'); f.append('clientId', id()); f.append('batch', batch); f.append('heldOn', day); if (retake) f.append('retake', '1'); return ok('POST', 'cover', f); }, day = '2027-01-10', row = async (key: string) => ok('GET', `rows/${key}`), rows = async (q = '') => ok('GET', `rows?${q}`);
const settled = async () => { for (let i = 0; i < 300; i++) { const s = await ok('GET', 'scans'); if (!s.counts.working) return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('queue stuck'); };
const scan = async (img: Uint8Array, batch?: string, heldOn?: string, student?: string) => { const f = new FormData(); f.append('file', new Blob([img as BlobPart], { type: 'image/jpeg' }), 'c.jpg'); f.append('clientId', id()); if (batch) f.append('batch', batch); if (heldOn) f.append('heldOn', heldOn); if (student) f.append('student', student); const { ids } = await ok('POST', 'scans', f); return (await settled()).items.find((x: any) => x.id === ids[0]); };
/** A person looks at every open answer and types what is really there. */
const check = async (truth: string[]) => { for (;;) { const r = await ok('GET', 'review'); if (!r.items.length) return; for (const a of r.items) await ok('POST', `answers/${a.id}`, { action: 'edit', value: truth[a.no - 1] }); } };

beforeAll(async () => {
  [ocr, w] = await Promise.all([startOcr(PORT, 'test-token'), world('Cup')]); who = w.owner; teacher = await w.member('centre_staff', { centre_id: w.c1 });
  ms = createMathScan({ pool, storage: diskStorage(mkdtempSync(path.join(tmpdir(), 'own-store-'))), ocr: httpOcr(`http://127.0.0.1:${PORT}`, 'test-token'), host: portalHost(async () => who), basePath: '/api/mathscan' });
  for (const [r, c] of [['A1', w.c1], ['A2', w.c1], ['B1', w.c2]] as const) await addStudent(w.owner, w.h, { name: `Pupil ${r}`, roll_no: r, centre_id: c, level_id: w.level('L - 1'), shift_id: w.s1 });
}, 60_000);
afterAll(() => { ocr?.kill(); });

describe('the championship, from the details page to the result', () => {
  const P1 = sums(21, 15, 3), P2 = sums(22, 15, 4), truth = [...right(P1), ...right(P2)], one = (seed: number, wrote = right(P1)) => ownPaper({ title: 'STATE ROUND', seed, tables: [{ sums: P1, written: wrote }] }), two = (seed: number, wrote = right(P2)) => ownPaper({ title: 'STATE ROUND P2', seed, tables: [{ sums: P2, written: wrote }] }), less = (l: string[], n: number) => l.map((v, i) => (i < n ? '' : v));
  const result = async (roll: string) => (await listStudents(w.owner, { championship: w.h, q: roll })).rows[0]!, pick = async (roll: string) => (await ok('GET', `pupils?q=${roll}`))[0].ref, page = (roll: string, name: string, seed: number, centre = 'ALPHA') => coverPage({ level: 'LEVEL - 2', full: 30, name, centre, roll }, seed); let level: string, ex1: Ctx, ex2: Ctx;
  beforeAll(async () => { level = w.level('L - 2'); await setLevelMax(w.owner, level, 30); await setLevelMax(w.owner, w.level('L - 1'), 30); for (const [r, n, c] of [['C-101', 'RAHUL BISWAS', w.c1], ['C-102', 'MITA PATRA', w.c2], ['C-103', 'TANIA DEY', w.c1]] as const) await addStudent(w.owner, w.h, { name: n, roll_no: r, centre_id: c, level_id: level, shift_id: w.s1 }); ex1 = await w.member('examiner'); ex2 = await w.member('examiner'); });
  it('finds the student, checks a paper nobody has seen before, and saves the marks', async () => {
    who = ex1; const b = id(), c = await cover(page('C-101', 'RAHUL BISWAS', 1), b); expect(c).toMatchObject({ waiting: false, cover: { level: 'L - 2', full: 30 }, student: { code: 'C-101', name: 'RAHUL BISWAS', meta: { Zone: expect.any(String) }, result: null } });
    await scan(one(3), b, day); await check(truth); expect(await row(b)).toMatchObject({ state: 'part', have: 15, marks: null }); expect((await result('C-101')).marks).toBeNull(); // one page is not the whole paper
    await scan(two(4), b, day); await check(truth); expect(await row(b)).toMatchObject({ state: 'done', name: 'RAHUL BISWAS', examiner: ex1.userName, marks: 30, max_marks: 30, correct: 30, wrong: 0, exam_title: 'L - 2 answer sheets', pages: [{ cover: true }, { page: 0 }, { page: 1 }] }); expect(await result('C-101')).toMatchObject({ marks: 30, position: 1, source: 'external' });
    const small = await ms.handle(new Request(`${base}/scans/${(await row(b)).pages[0].id}/image?small=1`)), big = await ms.handle(new Request(`${base}/scans/${(await row(b)).pages[0].id}/image`)); expect((await small.arrayBuffer()).byteLength).toBeLessThan((await big.arrayBuffer()).byteLength / 4);
  });
  it('shows an examiner the own scans only, the organiser all of them, with filters and pages', async () => {
    who = ex2; const b = id(); expect((await cover(page('C-102', 'MITA PATRA', 2, 'BETA'), b)).student.code).toBe('C-102'); await scan(one(5), b, day); await scan(two(6, less(right(P2), 2)), b, day); await check([...right(P1), ...less(right(P2), 2)]); expect(await result('C-102')).toMatchObject({ marks: 28, position: 2 });
    const mine = await rows(); expect(mine.rows.map((r: any) => r.code)).toEqual(['C-102']); expect(mine.rows[0]).toMatchObject({ correct: 28, blank: 2 }); who = ex1; expect((await rows()).rows.map((r: any) => r.code)).toEqual(['C-101']); for (const [m, u] of [['GET', `rows/${b}`], ['DELETE', `rows/${b}`], ['GET', `sheets/${mine.rows[0].sheet_id}`], ['GET', `scans/${mine.rows[0].pages[1].id}/image`]] as const) expect((await call(m, u)).status, u).toBe(404);
    who = w.owner; const codes = async (q: string) => (await rows(q)).rows.map((r: any) => r.code); expect(await codes('level=L%20-%202')).toEqual(['C-102', 'C-101']); expect(await codes('q=mita')).toEqual(['C-102']); expect(await codes('centre=036%20Alpha&level=L%20-%202&shift=Shift%201')).toEqual(['C-101']); expect(await codes(`examiner=${encodeURIComponent(ex2.userName)}&status=done`)).toContain('C-102'); expect(await codes('from=2020-01-01&to=2020-02-01')).toEqual([]);
    const all = await rows(), p2 = await rows('size=1&page=2'); expect(all.total).toBe(2); expect(p2.rows.map((r: any) => r.batch)).toEqual(all.rows.slice(1, 2).map((r: any) => r.batch)); const f = await ok('GET', 'filters'); expect(f.cup).toContain('L - 2'); expect(f.zones.length).toBeGreaterThan(1); expect(f.examiners.length).toBeGreaterThan(0);
  });
  it('asks when the details do not fit anybody, and adds a student who is not in the list', async () => {
    who = ex1; const b = id(), c = await cover(page('C-777', 'KABIR ROY', 3), b); expect(c.student).toBeNull(); expect(c.cover.fields.name).toContain('KABIR'); expect(await row(b)).toMatchObject({ state: 'help', name: null });
    expect((await call('POST', `batches/${b}`, { name: 'Kabir Roy', code: 'C-101', place: w.c1, level: 'L - 2', shift: 'Shift 1', heldOn: day, add: true })).status).toBe(422); // the roll number is taken
    await ok('POST', `batches/${b}`, { name: 'Kabir Roy', code: 'C-777', place: w.c1, level: 'L - 2', shift: 'Shift 1', heldOn: day, add: true }); await scan(one(7), b, day); await scan(two(8, less(right(P2), 3)), b, day); await check([...right(P1), ...less(right(P2), 3)]); expect(await result('C-777')).toMatchObject({ name: 'Kabir Roy', marks: 27 });
  });
  it('tells when the student has a result, and replaces it only after a yes', async () => {
    who = ex1; const b = id(), c = await cover(page('C-102', 'MITA PATRA', 9, 'BETA'), b); expect(c.student.result).toMatchObject({ marks: 28, max: 30 }); const ref = c.student.ref; const s1 = await scan(one(15), b, day); expect(s1).toMatchObject({ error_code: 'already_final' }); expect((await call('POST', `batches/${b}`, { ref, heldOn: day })).json.error.code).toBe('already_checked'); expect((await result('C-102')).marks).toBe(28);
    await ok('POST', `batches/${b}`, { ref, heldOn: day, replace: true }); await settled(); await scan(two(16, less(right(P2), 5)), b, day); await check([...right(P1), ...less(right(P2), 5)]); expect(await result('C-102')).toMatchObject({ marks: 25 }); expect(await row(b)).toMatchObject({ state: 'done', marks: 25 });
  });
  it('lets the examiner put an answer right in a finished result', async () => {
    who = ex1; const r = (await rows('q=C-777')).rows[0], x = (await row(r.sheet_id)).sheet.answers.find((a: any) => a.verdict === 'blank'); const d = await ok('POST', `answers/${x.id}`, { action: 'edit', value: truth[x.no - 1] }); expect(d).toMatchObject({ verdict: 'correct', sheetStatus: 'finalized' }); expect((await result('C-777')).marks).toBe(28);
    expect((await call('POST', `answers/${x.id}`, { action: 'edit', value: 'abc' })).status).toBe(422); expect((await result('C-777')).marks).toBe(28);
  });
  it('moves the marks when the wrong student was chosen, and says when a page is from another level', async () => {
    who = ex1; const b = id(); await ok('POST', `batches/${b}`, { ref: await pick('B1'), heldOn: day }); expect(await scan(one(17), b, day)).toMatchObject({ error_code: 'wrong_level' }); expect((await call('POST', `batches/${b}`, { name: 'Typed', place: w.c1, heldOn: day })).status).toBe(200);
    await ok('POST', `batches/${b}`, { ref: await pick('C-103'), heldOn: day }); await settled(); await scan(two(18), b, day); await check(truth); expect(await result('C-103')).toMatchObject({ marks: 30 }); expect((await result('B1')).marks).toBeNull();
    // a new paper that was learned for the wrong level is read again for the right one
    const Q = sums(51, 15, 3), c = id(); await ok('POST', `batches/${c}`, { ref: await pick('B1'), heldOn: day }); await scan(ownPaper({ title: 'L1', seed: 19, tables: [{ sums: Q, written: right(Q) }] }), c, day); await check(right(Q)); expect((await row(c)).exam_title).toBe('L - 1 answer sheets'); await setLevelMax(w.owner, w.level('L - 3'), 15); await addStudent(w.owner, w.h, { name: 'Level Three', roll_no: 'T-3', centre_id: w.c1, level_id: w.level('L - 3'), shift_id: w.s1 });
    await ok('POST', `batches/${c}`, { ref: await pick('T-3'), heldOn: day }); await settled(); await check(right(Q)); expect(await result('T-3')).toMatchObject({ marks: 15, position: 1 }); who = w.owner; expect((await ok('GET', 'exams')).some((e: any) => e.title === 'L - 1 answer sheets')).toBe(false);
  });
  it('deletes a scan with its pictures and its marks', async () => {
    who = ex1; const r = (await rows('q=C-777')).rows[0]; await ok('DELETE', `rows/${r.sheet_id}`); expect((await result('C-777')).marks).toBeNull(); expect((await rows('q=C-777')).rows).toEqual([]); for (const p of r.pages) expect((await call('GET', `scans/${p.id}/image`)).status).toBe(404);
    who = w.owner; await publish(w.owner, { championship: w.h, level: null, shift: null }, true); const p = (await rows('q=C-103')).rows[0]; expect((await call('DELETE', `rows/${p.sheet_id}`)).status).toBe(409); expect((await result('C-103')).marks).toBe(30);
    who = teacher; expect((await rows('q=C-103')).rows).toEqual([]); who = w.owner;
  });
}, 150_000);
