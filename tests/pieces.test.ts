import { createMathScan, diskStorage, httpOcr, join, matchPaper } from '@nexvora/mathscan';
import { portalHost } from '@suite/mathscan-portal';
import { addStudent, pool, setLevelMax } from '@suite/core';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { world } from './helpers';
import { ownPaper, part, right, startOcr, sums } from './ocr';

// The examiner moves the phone over the sheets of one student from any side, takes one or many pictures, and presses Stop.
let ocr: ChildProcess, w: Awaited<ReturnType<typeof world>>, ms: ReturnType<typeof createMathScan>; const PORT = 8191, base = 'http://portal.test/api/mathscan', id = () => crypto.randomUUID(), day = '2026-12-20';
const call = async (method: string, p: string, body?: unknown) => { const form = body instanceof FormData, r = await ms.handle(new Request(`${base}/${p}`, { method, body: form ? body : body ? JSON.stringify(body) : undefined })); return { status: r.status, json: await r.json().catch(() => null) as any }; };
const ok = async (method: string, p: string, body?: unknown) => { const r = await call(method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const settled = async () => { for (let i = 0; i < 400; i++) { const s = await ok('GET', 'scans'); if (!s.counts.working) return s.items as any[]; await new Promise((r) => setTimeout(r, 200)); } throw new Error('queue stuck'); };
const scan = async (img: Uint8Array, batch: string, name = 'c.jpg') => { const f = new FormData(); f.append('file', new Blob([img as BlobPart], { type: 'image/jpeg' }), name); f.append('clientId', id()); f.append('batch', batch); f.append('heldOn', day); const { ids } = await ok('POST', 'scans', f); return (await settled()).find((x) => x.id === ids[0]); };
const T1 = sums(31, 15, 4), T2 = sums(32, 15, 5), T3 = sums(33, 10, 3), key = [T1, T2, T3].flatMap(right), ALL = [T1, T2, T3].flat().map((l) => l.join()); // the questions are numbered in the order the pictures came
const copy = (seed: number, wrote = key) => ownPaper({ title: 'DISTRICT', seed, tables: [{ sums: T1, written: wrote.slice(0, 15) }, { sums: T2, written: wrote.slice(15, 30) }, { sums: T3, written: wrote.slice(30) }] });
const check = async (truth: string[], only?: string) => { for (;;) { const items = (await ok('GET', 'review')).items.filter((a: any) => !only || a.sheet_id === only); if (!items.length) return; for (const a of items) await ok('POST', `answers/${a.id}`, { action: 'edit', value: truth[ALL.indexOf(a.lines.join())] }); } };
const TOP: [number, number, number, number] = [0, 0, 1, 0.57], BOTTOM: [number, number, number, number] = [0, 0.55, 1, 1], LEFT: [number, number, number, number] = [0, 0, 0.62, 1], RIGHT: [number, number, number, number] = [0.4, 0, 1, 1];

beforeAll(async () => {
  [ocr, w] = await Promise.all([startOcr(PORT, 'test-token'), world('Pieces')]);
  ms = createMathScan({ pool, storage: diskStorage(mkdtempSync(path.join(tmpdir(), 'pieces-'))), ocr: httpOcr(`http://127.0.0.1:${PORT}`, 'test-token'), host: portalHost(async () => w.owner), basePath: '/api/mathscan' });
  await setLevelMax(w.owner, w.level('L - 1'), 40);
  for (const r of ['D0', 'D1', 'D2', 'D3']) await addStudent(w.owner, w.h, { name: `Pupil ${r}`, roll_no: r, centre_id: w.c1, level_id: w.level('L - 1'), shift_id: w.s1 });
}, 60_000);
afterAll(() => { ocr?.kill(); });

describe('one answer on two pictures', () => {
  const r = (text: string, confidence = 1, flags: string[] = []) => ({ text, confidence, flags }), had = (text: string, o: object = {}) => ({ ...r(text), auto: false, decided: false, ...o });
  it('is never settled by the reader when both are clear and differ', () => { expect(join(had('12', { auto: true }), r('17'), '12')).toBe('ask'); expect(join(had('17'), r('12'), '12')).toBe('ask'); expect(join(had('', { auto: true }), r('12'), '12')).toBe('ask'); expect(join(had('12', { auto: true }), r(''), '12')).toBe('ask'); });
  it('takes the clear one, and leaves alone what a person decided', () => { expect(join(had('12', { confidence: 0.6 }), r('17'), '17')).toBe('take'); expect(join(had('12', { auto: true }), r('17', 0.6), '12')).toBe('keep'); expect(join(had('12', { decided: true }), r('17'), '17')).toBe('keep'); expect(join(had('12', { auto: true }), r('12'), '12')).toBe('keep'); expect(join(had('12', { flags: ['differs'] }), r('17'), '17')).toBe('keep'); });
});

describe('finding a part of a paper', () => {
  const q = (lines: number[]) => ({ lines, sure: 1, text: '', confidence: 1, flags: [], place: { x: 0, y: 0, w: 1, h: 1 } }), t = (l: number[][], cut = false) => ({ cut, questions: l.map(q) }), nos = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);
  const paper = { id: 'p', layout: { version: 1 as const, pages: 2, regions: [] as [], own: [{ tables: [{ nos: nos(15), lines: T1 }], hand: [] }, { tables: [{ nos: nos(15, 16), lines: T2 }, { nos: nos(10, 31), lines: T3 }], hand: [] }] } };
  it('gives each sum its own number, over several pages', () => { const m = matchPaper([t(T2.slice(6), true), t(T1.slice(0, 5), true)], [paper])!; expect(m.answers.map((a) => a.no)).toEqual([...nos(5), ...nos(9, 22)]); expect(m.page).toBe(1); expect(m.extra).toEqual([]); });
  it('does not guess: strange sums match nothing, whole unknown tables are reported', () => { const odd = sums(99, 10, 4); expect(matchPaper([t(odd)], [paper])).toBeNull(); expect(matchPaper([t(T1.slice(0, 2), true)], [paper])).toBeNull(); expect(matchPaper([t(T1), t(odd), t(odd.slice(0, 5), true)], [paper])!.extra).toEqual([1]); });
});

describe('a copy scanned in pieces', () => {
  let paper: string;
  it('needs no setting up, also when the first copy comes in several pictures', async () => {
    const b = id(), img = copy(1); expect(await scan(part(img, BOTTOM), b)).toMatchObject({ error_code: 'who_first' }); expect(await scan(part(img, TOP), b)).toMatchObject({ error_code: 'who_first' }); await ok('POST', `batches/${b}`, { ref: (await ok('GET', 'pupils?q=D0'))[0].ref, heldOn: day });
    const now = (await settled()).filter((x) => x.batch === b); expect(now.map((x) => x.status)).toEqual(['done', 'done']); await check(key, now[0].sheet_id); paper = (await ok('GET', 'exams'))[0].id; const e = await ok('GET', `exams/${paper}`); expect(e.questions).toHaveLength(40); expect(e.questions.map((q: any) => q.answer).sort()).toEqual([...key].sort());
    expect(await ok('GET', `sheets/${now[0].sheet_id}`)).toMatchObject({ status: 'finalized', result: { marks: 40, max_marks: 40 } }); expect((await ok('GET', `rows/${b}`))).toMatchObject({ state: 'done', name: 'Pupil D0', marks: 40 });
  }, 60_000);
  it('is complete after the last picture, whatever the order, with overlaps counted once', async () => {
    const b = id(), img = copy(2), [p] = await ok('GET', 'pupils?q=D1'); await ok('POST', `batches/${b}`, { ref: p.ref, heldOn: day });
    const a = await scan(part(img, RIGHT), b); expect(a).toMatchObject({ status: 'done', learner_name: 'Pupil D1', need: 40 }); expect(a.have).toBeGreaterThan(20); expect(a.have).toBeLessThan(40); await check(key, a.sheet_id); const half = await ok('GET', `sheets/${a.sheet_id}`); expect(half.status).toBe('partial'); expect(half.result).toBeNull();
    await scan(part(img, LEFT), b); await check(key, a.sheet_id); const done = await ok('GET', `sheets/${a.sheet_id}`); expect(done).toMatchObject({ status: 'finalized', result: { marks: 40, max_marks: 40, correct: 40 } });
    await scan(img, b); const again = await ok('GET', `sheets/${a.sheet_id}`); expect(again).toMatchObject({ status: 'finalized', result: { marks: 40 } }); expect((await settled()).filter((x) => x.batch === b && x.status === 'failed')).toEqual([]); // one picture more than needed changes nothing
  }, 60_000);
  it('never mixes the next student in when Stop was forgotten', async () => {
    const mine = key.map((v, i) => (i % 2 ? v : '')), b = id(), first = await scan(copy(3, mine), b); expect(first.status).toBe('done'); const two = copy(4), x = await scan(part(two, TOP), b); expect(x).toMatchObject({ status: 'failed', error_code: 'other_student' }); expect(await scan(part(two, BOTTOM), b)).toMatchObject({ error_code: 'other_student' });
    const next = id(), [p] = await ok('GET', 'pupils?q=D2'); await ok('POST', `batches/${next}`, { ref: p.ref, heldOn: day }); expect((await call('POST', `scans/${first.id}/next`, { batch: next })).status).toBe(404); await ok('POST', `scans/${x.id}/next`, { batch: next }); const rows = await settled(); expect(rows.filter((r) => r.batch === next).map((r) => r.learner_name)).toEqual(['Pupil D2', 'Pupil D2']);
    const sheet = rows.find((r) => r.batch === next).sheet_id; await check(key, sheet); expect(await ok('GET', `sheets/${sheet}`)).toMatchObject({ status: 'finalized', result: { marks: 40 } }); await check(mine, first.sheet_id); const [q] = await ok('GET', 'pupils?q=D3'); await ok('POST', `batches/${b}`, { ref: q.ref, heldOn: day }); expect(await ok('GET', `sheets/${first.sheet_id}`)).toMatchObject({ status: 'finalized', learner_name: 'Pupil D3', result: { marks: 20, blank: 20 } });
  }, 60_000);
  it('says nothing about pictures of the bare table that the camera took by itself', async () => {
    const bare = part(copy(5), [0, 0, 1, 0.12]), b = id(); expect(await scan(bare, b, 'auto-1.jpg')).toBeUndefined(); expect(await scan(bare, b)).toMatchObject({ status: 'failed', error_code: 'corners_missing' }); expect(paper).toBeTruthy();
  }, 60_000);
});
