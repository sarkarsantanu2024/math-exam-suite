import { bandsProblem, createMathScan, diskStorage, fitBands, gradeOf, httpOcr, settle } from '@nexvora/mathscan';
import { portalHost } from '@suite/mathscan-portal';
import { addStudent, listStudents, pool, publish, setLevelMax, type Ctx } from '@suite/core';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { world } from './helpers';
import { ownPaper, right, startOcr, sums } from './ocr';

let ocr: ChildProcess, w: Awaited<ReturnType<typeof world>>, who: Ctx, ms: ReturnType<typeof createMathScan>, teacher: Ctx, other: Ctx; const PORT = 8193, base = 'http://portal.test/api/mathscan', id = () => crypto.randomUUID();
const call = async (method: string, p: string, body?: unknown) => { const form = body instanceof FormData, r = await ms.handle(new Request(`${base}/${p}`, { method, body: form ? body : body ? JSON.stringify(body) : undefined })); return { status: r.status, json: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null }; };
const ok = async (method: string, p: string, body?: unknown) => { const r = await call(method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const settled = async () => { for (let i = 0; i < 300; i++) { const s = await ok('GET', 'scans'); if (!s.counts.working) return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('queue stuck'); };
const scan = async (img: Uint8Array, batch?: string, heldOn?: string, student?: string) => { const f = new FormData(); f.append('file', new Blob([img as BlobPart], { type: 'image/jpeg' }), 'c.jpg'); f.append('clientId', id()); if (batch) f.append('batch', batch); if (heldOn) f.append('heldOn', heldOn); if (student) f.append('student', student); const { ids } = await ok('POST', 'scans', f); return (await settled()).items.find((x: any) => x.id === ids[0]); };
/** A person looks at every open answer and types what is really there. */
const check = async (truth: string[]) => { for (;;) { const r = await ok('GET', 'review'); if (!r.items.length) return; for (const a of r.items) await ok('POST', `answers/${a.id}`, { action: 'edit', value: a.hand ? '4' : truth[a.no - 1] }); } };
const T1 = sums(3, 15, 4), T2 = sums(4, 10, 3), key = [...right(T1), ...right(T2)], photo = (written: string[], seed: number, turn = 0) => ownPaper({ title: 'KIDS-9', seed, turn, tables: [{ sums: T1, written: written.slice(0, 15) }, { sums: T2, written: written.slice(15) }] });

beforeAll(async () => {
  [ocr, w] = await Promise.all([startOcr(PORT, 'test-token'), world('Papers')]); who = w.owner; teacher = await w.member('centre_staff', { centre_id: w.c1 }); other = await w.member('centre_staff', { centre_id: w.c2 });
  ms = createMathScan({ pool, storage: diskStorage(mkdtempSync(path.join(tmpdir(), 'own-store-'))), ocr: httpOcr(`http://127.0.0.1:${PORT}`, 'test-token'), host: portalHost(async () => who), basePath: '/api/mathscan' });
  for (const [r, c] of [['A1', w.c1], ['A2', w.c1], ['B1', w.c2]] as const) await addStudent(w.owner, w.h, { name: `Pupil ${r}`, roll_no: r, centre_id: c, level_id: w.level('L - 1'), shift_id: w.s1 });
}, 60_000);
afterAll(() => { ocr?.kill(); });

describe('settling an answer without a person', () => {
  const r = (text: string, confidence = 1, flags: string[] = []) => ({ lines: [], sure: 1, text, confidence, flags, place: { x: 0, y: 0, w: 1, h: 1 } });
  it('never takes a mark away for writing that only looks wrong', () => { expect(settle(r('48'), '48')).toBe(true); expect(settle(r('98'), '48')).toBe(false); expect(settle(r('126'), '26')).toBe(false); expect(settle(r('14'), '32')).toBe(true); expect(settle(r('14', 0.8), '32')).toBe(false); expect(settle(r('51'), '56')).toBe(false); expect(settle(r('1'), '6')).toBe(false); expect(settle(r('02'), '2')).toBe(true); expect(settle(r('', 0.5, ['faint']), '7')).toBe(false); expect(settle(r(''), '7')).toBe(true); expect(settle(r('7', 1, ['mark']), '7')).toBe(false); });
});

describe('grades by marks', () => {
  const chart = [[128, 130], [123, 127], [118, 122], [111, 117], [101, 110]].map(([min, max], i) => ({ position: i + 1, min: min!, max: max! }));
  it('follows the chart of the level', () => { expect([130, 128, 127, 118, 101, 100].map((m) => gradeOf(m, chart))).toEqual(['1st', '1st', '2nd', '3rd', '5th', '']); expect(gradeOf(127.5, chart)).toBe(''); expect(gradeOf(127.5, chart, true)).toBe('2nd'); expect(fitBands(chart, 130, 130)).toEqual(chart); });
  it('fits a paper with other full marks without gaps or overlaps', () => { const b = fitBands(chart, 130, 100); expect(b.map((x) => [x.min, x.max])).toEqual([[98, 100], [95, 97], [91, 94], [85, 90], [78, 84]]); for (const to of [10, 20, 37.5, 50, 75, 200]) expect(bandsProblem(fitBands(chart, 130, to), to), `${to}`).toBeNull(); expect(bandsProblem([{ position: 1, min: 90, max: 100 }, { position: 2, min: 80, max: 90 }], 100)).toContain('overlaps'); expect(bandsProblem([{ position: 1, min: 90, max: 101 }], 100)).toContain('at most 100'); });
});

describe('printed papers without codes', () => {
  let paper: string; const b1 = id();
  it('learns a new paper from its first copy, with the answers added up', async () => {
    const s = await scan(photo(key, 1), b1, '2026-12-24'); expect(s).toMatchObject({ status: 'failed', error_code: 'new_paper' }); const d = await ok('GET', `scans/${s.id}/paper`); expect(d.tables.map((t: any) => t.questions.map((q: any) => q.lines))).toEqual([T1, T2]);
    paper = (await ok('POST', 'papers', { scanId: s.id, title: 'KIDS-9 monthly', level: 'KIDS-9', cadence: 'monthly', tables: d.tables.map((t: any, i: number) => ({ marks: i ? 1 : 1.5, questions: t.questions.map((q: any) => ({ lines: q.lines })) })), hand: [{ prompt: 'Draw the beads', marks: 5 }], bands: [{ position: 1, min: 37, max: 37.5 }, { position: 2, min: 30, max: 36 }] })).id;
    const now = (await settled()).items.find((x: any) => x.id === s.id); expect(now).toMatchObject({ status: 'done', named: false, sheet_status: 'review' }); const e = await ok('GET', `exams/${paper}`); expect(e.questions).toHaveLength(26); expect(e.questions.slice(0, 25).map((q: any) => q.answer)).toEqual(key);
    expect((await call('POST', 'papers', { scanId: s.id, title: 'Again', cadence: 'daily', tables: [{ marks: 1, questions: [{ lines: [1, 2] }] }] })).status).toBe(409);
  });
  it('gives no result before the student is known, then saves it without touching the championship', async () => {
    await check(key); const sheet = (await ok('GET', 'scans')).items[0].sheet_id; expect((await ok('GET', `sheets/${sheet}`)).status).toBe('ready'); expect((await call('POST', `sheets/${sheet}/finalize`)).json.error.code).toBe('no_name');
    const [p] = await ok('GET', 'pupils?q=A1'); expect(p).toMatchObject({ name: 'Pupil A1', meta: { Centre: '036 Alpha' } }); await ok('POST', `batches/${b1}`, { ref: p.ref, heldOn: '2026-12-24' });
    const s = await ok('GET', `sheets/${sheet}`); expect(s).toMatchObject({ status: 'finalized', learner_code: 'A1', held_on: '2026-12-24' }); expect(s.result).toMatchObject({ marks: 15 * 1.5 + 10 + 4, max_marks: 37.5, correct: 25, wrong: 0, accuracy: 100 }); expect(s.grade).toBe('2nd');
    const row = async () => (await ok('GET', `reports/results?exam=${paper}`)); expect((await row()).rows[0]).toMatchObject({ marks: 36.5, max: 37.5, grade: '2nd' }); expect((await row()).columns.map((c: any) => c.label)).not.toContain('Wrong'); expect((await call('PUT', `papers/${paper}/grades`, [{ position: 1, min: 30, max: 40 }])).status).toBe(422);
    await ok('PUT', `papers/${paper}/grades`, [{ position: 1, min: 36, max: 37.5 }]); expect((await row()).rows[0].grade).toBe('1st'); expect((await ok('GET', 'scans')).items[0].grade).toBe('1st'); expect((await listStudents(w.owner, { championship: w.h, q: 'A1' })).rows[0]!.marks).toBeNull();
  });
  it('reads the next copy by itself, also upside down, for a typed student', async () => {
    const wrote = [...key]; wrote[0] = ''; wrote[20] = ''; const b = id(); const s = await scan(photo(wrote, 5, 2), b, '2026-12-24'); expect(s).toMatchObject({ status: 'done', exam_title: 'KIDS-9 monthly', named: false });
    expect((await call('POST', `batches/${b}`, { name: 'New Child', place: 'nowhere', heldOn: '2026-12-24' })).json.error.code).toBe('no_place'); await ok('POST', `batches/${b}`, { name: 'New Child', code: 'X9', place: w.c2, shift: 'Shift 1', heldOn: '2026-12-24' }); await check(wrote);
    expect(await ok('GET', `sheets/${s.sheet_id}`)).toMatchObject({ status: 'finalized', learner_name: 'New Child', learner_meta: { Centre: expect.stringContaining('Beta'), Shift: 'Shift 1' }, result: { correct: 23, blank: 2 } });
  });
  it('asks before a second copy of the same month replaces the first; next month is a new one', async () => {
    const [p] = await ok('GET', 'pupils?q=A1'), b = id(), s = await scan(photo(key, 7), b, '2026-12-25'); const r = await call('POST', `batches/${b}`, { ref: p.ref, heldOn: '2026-12-25' }); expect(r.json.error.code).toBe('already_checked'); expect((await ok('GET', `sheets/${s.sheet_id}`)).named).toBe(false);
    await ok('POST', `batches/${b}`, { ref: p.ref, heldOn: '2027-01-20' }); await check(key); expect((await ok('GET', `reports/results?exam=${paper}`)).rows.filter((x: any) => x.code === 'A1')).toHaveLength(2);
    const c = await ok('GET', `reports/centres?exam=${paper}`); expect(c.rows.map((x: any) => [x.name.slice(0, 3), x.when, x.n])).toEqual([['036', 'Jan 2027', 1], ['036', 'Dec 2026', 1], [expect.any(String), 'Dec 2026', 1]]);
  });
  it('lets a teacher check copies of the own centre only', async () => {
    who = teacher; expect((await ok('GET', 'places')).places).toHaveLength(1); expect(await ok('GET', 'pupils?q=B1')).toEqual([]); expect((await ok('GET', 'exams')).map((e: any) => e.title)).toEqual(['KIDS-9 monthly']); expect((await ok('GET', 'reports/results')).rows.every((r: any) => r.m_Centre.startsWith('036'))).toBe(true);
    const mine = await scan(photo(key, 9), id(), '2026-12-26'); expect(mine).toMatchObject({ status: 'done', named: false }); const [p] = await ok('GET', 'pupils?q=A2'); await ok('POST', `batches/${mine.batch}`, { ref: p.ref, heldOn: '2026-12-26' }); await check(key); expect((await ok('GET', `sheets/${mine.sheet_id}`)).status).toBe('finalized');
    for (const [m, u, b] of [['POST', 'exams', {}], ['POST', `exams/${paper}/publish`, {}], ['GET', `exams/${paper}/sheets.pdf`, undefined]] as const) expect((await call(m, u, b)).status, u).toBe(403); expect((await call('POST', `exams/${paper}/key`, { no: 1, answer: '1' })).status).toBe(404); expect((await call('DELETE', `papers/${paper}`)).status).toBe(404);
    who = other; expect((await call('GET', `sheets/${mine.sheet_id}`)).status).toBe(404); expect((await call('GET', `scans/${mine.id}/image`)).status).toBe(404); expect((await call('POST', `batches/${mine.batch}`, { name: 'Thief', place: w.c2, heldOn: '2026-12-26' })).status).toBe(404); expect((await ok('GET', 'scans')).items.map((x: any) => x.learner_name)).toEqual(['New Child']);
    who = w.owner; expect((await ok('GET', 'scans')).items.some((x: any) => x.id === mine.id)).toBe(true);
  });
  it('keeps a paper a centre set up to that centre', async () => {
    who = teacher; const D = sums(11, 10, 3), img = (seed: number) => ownPaper({ title: 'DAILY', seed, tables: [{ sums: D, written: right(D) }] }), s = await scan(img(1), id()), d = await ok('GET', `scans/${s.id}/paper`); const day = (await ok('POST', 'papers', { scanId: s.id, title: 'Daily 1', cadence: 'daily', tables: d.tables.map((t: any) => ({ marks: 1, questions: t.questions.map((q: any) => ({ lines: q.lines })) })) })).id; await settled();
    who = other; expect((await call('GET', `exams/${day}`)).status).toBe(404); expect(await scan(img(2), id())).toMatchObject({ error_code: 'new_paper' }); who = w.owner; expect((await ok('GET', 'exams')).some((e: any) => e.id === day)).toBe(true);
  });
}, 90_000);

describe('championship papers without codes', () => {
  const P1 = sums(21, 10, 3), P2 = sums(22, 10, 4), truth = [...right(P1), ...right(P2)], one = (seed: number) => ownPaper({ title: 'STATE ROUND', seed, tables: [{ sums: P1, written: right(P1) }] }), two = (seed: number, wrote = right(P2)) => ownPaper({ title: 'STATE ROUND P2', seed, tables: [{ sums: P2, written: wrote }] }), tables = (d: any, marks = 2) => d.tables.map((t: any) => ({ marks, questions: t.questions.map((q: any) => ({ lines: q.lines })) }));
  const result = async (roll: string) => (await listStudents(w.owner, { championship: w.h, q: roll })).rows[0]!, day = '2027-01-10', pick = async (roll: string) => (await ok('GET', `pupils?q=${roll}`))[0].ref; let paper: string, level: string;
  beforeAll(async () => { who = w.owner; level = w.level('L - 2'); await setLevelMax(w.owner, level, 30); for (const [r, c] of [['C1', w.c1], ['C2', w.c2], ['C3', w.c1]] as const) await addStudent(w.owner, w.h, { name: `Champ ${r}`, roll_no: r, centre_id: c, level_id: level, shift_id: w.s1 }); });
  it('only the head office sets one up, never above the full marks of the level', async () => {
    const s = await scan(one(1), id(), day), d = await ok('GET', `scans/${s.id}/paper`), body = { scanId: s.id, title: 'State round L-2', level, cadence: 'championship', tables: tables(d) }; expect(d.groups.some((g: any) => g.ref === level)).toBe(true);
    who = teacher; const t = await scan(one(2), id(), day); expect(t).toMatchObject({ error_code: 'new_paper' }); expect((await ok('GET', `scans/${t.id}/paper`)).groups).toEqual([]); expect((await call('POST', 'papers', { ...body, scanId: t.id })).status).toBe(403); who = w.owner;
    expect((await call('POST', 'papers', { ...body, tables: tables(d).map((x: any) => ({ ...x, marks: 4 })) })).json.error.code).toBe('too_many_marks'); paper = (await ok('POST', 'papers', body)).id; await settled();
  });
  it('waits for every page, then marks, result and position appear by themselves', async () => {
    const b = id(); await scan(one(3), b, day); await ok('POST', `batches/${b}`, { ref: await pick('C1'), heldOn: day }); await check(truth); expect((await result('C1')).marks).toBeNull(); // one page of the paper is not set up yet
    const s = await scan(two(4), b, day); expect(s).toMatchObject({ error_code: 'new_paper' }); await ok('POST', 'papers', { scanId: s.id, title: 'State round L-2', level, cadence: 'championship', addTo: paper, tables: tables(await ok('GET', `scans/${s.id}/paper`), 1) }); await settled(); await check(truth); expect(await result('C1')).toMatchObject({ marks: 30, position: 1, source: 'external' });
    const c = id(), wrote = right(P2); wrote[0] = ''; await scan(one(5), c, day); await scan(two(6, wrote), c, day); await ok('POST', `batches/${c}`, { ref: await pick('C2'), heldOn: day }); const now = [...truth]; now[10] = ''; await check(now); expect(await result('C2')).toMatchObject({ marks: 29, position: 2 }); // no button in between
  });
  it('puts both pages of a new scan in the place of the old result after a yes', async () => {
    const b = id(), ref = await pick('C2'), wrote = right(P2); wrote[0] = ''; wrote[1] = ''; await ok('POST', `batches/${b}`, { ref, heldOn: day }); const s1 = await scan(one(15), b, day), s2 = await scan(two(16, wrote), b, day); for (const s of [s1, s2]) expect(s).toMatchObject({ error_code: 'already_final', there: { code: 'C2', marks: 29, max: 30 } }); expect(await result('C2')).toMatchObject({ marks: 29 });
    await ok('POST', `scans/${s2.id}/replace`); await settled(); const now = [...truth]; now[10] = ''; now[11] = ''; await check(now); expect(await result('C2')).toMatchObject({ marks: 28, position: 2 }); expect((await ok('GET', 'scans')).items.filter((x: any) => x.there)).toEqual([]);
    const c = id(); await ok('POST', `batches/${c}`, { ref, heldOn: day }); await scan(one(5), c, day); await scan(two(6, [''].concat(right(P2).slice(1))), c, day); const again = (await ok('GET', 'scans')).items.find((x: any) => x.there); await ok('POST', `scans/${again.id}/replace`); await settled(); now[11] = truth[11]!; await check(now); expect(await result('C2')).toMatchObject({ marks: 29 });
  });
  it('refuses a typed name, a student of another level and a second copy', async () => {
    const b = id(); await scan(one(7), b, day); expect((await call('POST', `batches/${b}`, { name: 'Typed Child', place: w.c1, heldOn: day })).json.error.code).toBe('not_registered'); expect((await call('POST', `batches/${b}`, { ref: await pick('C1'), heldOn: day })).json.error.code).toBe('already_checked');
    expect((await call('POST', `batches/${b}`, { ref: await pick('B1'), heldOn: day })).json.error.message).toContain('registered in L - 1, but the paper is for L - 2'); // told at once, before anything is saved
    const early = id(); await ok('POST', `batches/${early}`, { ref: await pick('B1'), heldOn: day }); expect(await scan(one(9), early, day)).toMatchObject({ status: 'done', named: false }); expect((await result('B1')).marks).toBeNull(); // chosen before the scan: asked again
    await ok('POST', `batches/${b}`, { ref: await pick('C3'), heldOn: day }); await scan(two(8), b, day); await check(truth); expect(await result('C3')).toMatchObject({ marks: 30, position: 1 });
  });
  it('stays hidden from centres until published; reopening takes the marks back', async () => {
    who = teacher; expect((await ok('GET', 'exams')).some((e: any) => e.id === paper)).toBe(false); expect((await call('GET', `exams/${paper}`)).status).toBe(404); expect((await ok('GET', 'reports/results')).rows.some((r: any) => /^C\d$/.test(r.code))).toBe(false); expect((await listStudents(teacher, { championship: w.h, q: 'C1' })).rows[0]!.marks).toBeNull(); who = w.owner;
    const sheet = (await ok('GET', 'scans')).items.find((x: any) => x.learner_code === 'C2').sheet_id; await ok('POST', `sheets/${sheet}/reopen`); expect((await result('C2')).marks).toBeNull(); await ok('POST', `sheets/${sheet}/finalize`); expect(await result("C2")).toMatchObject({ marks: 29, position: 3 });
    await publish(w.owner, { championship: w.h, level: null, shift: null }, true); expect((await listStudents(teacher, { championship: w.h, q: 'C1' })).rows[0]).toMatchObject({ marks: 30, position: 1 }); expect((await call('POST', `sheets/${sheet}/reopen`)).status).toBe(409);
  });
}, 90_000);
