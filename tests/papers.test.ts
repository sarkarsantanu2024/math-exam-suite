import { bandsProblem, coverOf, createMathScan, diskStorage, fitBands, gradeOf, guess, httpOcr, settle, type Pupil } from '@nexvora/mathscan';
import { portalHost } from '@suite/mathscan-portal';
import { addStudent, listStudents, pool, type Ctx } from '@suite/core';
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
const row = async (key: string) => ok('GET', `rows/${key}`), rows = async (q = '') => ok('GET', `rows?${q}`);
const settled = async () => { for (let i = 0; i < 300; i++) { const s = await ok('GET', 'scans'); if (!s.counts.working) return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('queue stuck'); };
const scan = async (img: Uint8Array, batch?: string, heldOn?: string, student?: string) => { const f = new FormData(); f.append('file', new Blob([img as BlobPart], { type: 'image/jpeg' }), 'c.jpg'); f.append('clientId', id()); if (batch) f.append('batch', batch); if (heldOn) f.append('heldOn', heldOn); if (student) f.append('student', student); const { ids } = await ok('POST', 'scans', f); return (await settled()).items.find((x: any) => x.id === ids[0]); };
/** A person looks at every open answer and types what is really there. */
const check = async (truth: string[]) => { for (;;) { const r = await ok('GET', 'review'); if (!r.items.length) return; for (const a of r.items) await ok('POST', `answers/${a.id}`, { action: 'edit', value: truth[a.no - 1] }); } };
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

describe('who a details page belongs to', () => {
  const p = (code: string, name: string, Centre: string, Level = 'BASIC'): Pupil => ({ ref: `student:${code}`, code, name, scope: 'x', meta: { Centre, Level } }), list = [p('C-220', 'Afsana Hosen', '036 MMA Sneha Academy'), p('C-221', 'Asif Hosen', '036 MMA Sneha Academy'), p('A-1672', 'Ayan Ghose', '040 MMA Saknara', 'K - 1'), p('B-12', 'Riya Sen', '041 Howrah')];
  const c = (roll: string, name: string, centre = '', o: object = {}) => coverOf({ fields: { ...(roll && { roll: { text: roll, sure: 0.9, place: null as any } }), ...(name && { name: { text: name, sure: 0.9, place: null as any } }), ...(centre && { centre: { text: centre, sure: 0.3, place: null as any } }) }, texts: [{ text: 'KIDS - 1', sure: 1, size: 0.1 }, { text: 'Full Marks : 80', sure: 1, size: 0.05 }], ...o }, ['K - 1', 'BASIC', 'L - 1']);
  it('reads level, full marks and unclear parts', () => { expect(c('A-1672', 'AYAN', 'SAKNARA')).toMatchObject({ level: 'K - 1', full: 80, unclear: ['centre'], fields: { roll: 'A-1672' } }); });
  it('is certain only when two details agree', () => {
    expect(guess(c('C 22O', 'AFSANA HOSEN'), list).sure?.code).toBe('C-220'); expect(guess(c('A-1672', 'AYAM GHOS', 'SAKNARA'), list).sure?.code).toBe('A-1672'); expect(guess(c('', 'RIYA SEN', 'HOWRAH'), list).sure?.code).toBe('B-12');
    expect(guess(c('C-221', 'AFSANA HOSEN', 'SNEHA ACADEMY'), list).sure?.code).not.toBe('C-221'); expect(guess(c('C-220', 'KABIR ROY'), list)).toMatchObject({ sure: null, maybe: [{ code: 'C-220' }, { code: 'C-221' }] }); expect(guess(c('', ''), list)).toEqual({ sure: null, maybe: [] });
  });
});

describe('class copies, without setting anything up', () => {
  const b1 = id(); let paper: string;
  it('asks for the student first, then checks the very first copy by its printed sums', async () => {
    who = teacher; expect(await scan(photo(key, 1), b1, '2026-12-24')).toMatchObject({ status: 'failed', error_code: 'who_first' }); const [p] = await ok('GET', 'pupils?q=A1'); expect(p).toMatchObject({ name: 'Pupil A1', meta: { Centre: '036 Alpha' } });
    await ok('POST', `batches/${b1}`, { ref: p.ref, heldOn: '2026-12-24' }); const s = (await settled()).items[0]; expect(s).toMatchObject({ status: 'done', named: true }); await check(key); paper = (await ok('GET', 'exams'))[0].id; const e = await ok('GET', `exams/${paper}`); expect(e.questions.map((q: any) => q.answer)).toEqual(key); expect(e).toMatchObject({ cadence: 'class', group_name: 'L - 1' });
    const x = await ok('GET', `sheets/${s.sheet_id}`); expect(x).toMatchObject({ status: 'finalized', learner_code: 'A1', result: { marks: 25, max_marks: 25, correct: 25, wrong: 0 } }); expect((await listStudents(w.owner, { championship: w.h, q: 'A1' })).rows[0]!.marks).toBeNull(); // a class copy never touches the championship
    await ok('PUT', `papers/${paper}/grades`, [{ position: 1, min: 24, max: 25 }]); expect((await rows()).rows[0]).toMatchObject({ name: 'Pupil A1', code: 'A1', marks: 25, correct: 25, wrong: 0, grade: '1st', state: 'done', pages: [{ cover: false }] }); expect((await call('PUT', `papers/${paper}/grades`, [{ position: 1, min: 20, max: 40 }])).status).toBe(422);
  });
  it('reads the next copy by itself, also upside down, for a typed student', async () => {
    const wrote = [...key]; wrote[0] = ''; wrote[20] = ''; const b = id(); const s = await scan(photo(wrote, 5, 2), b, '2026-12-24'); expect(s).toMatchObject({ status: 'done', named: false }); expect((await row(b)).state).toBe('help'); expect((await call('POST', `batches/${b}`, { name: 'New Child', place: w.c2, heldOn: '2026-12-24' })).json.error.code).toBe('no_place');
    await ok('POST', `batches/${b}`, { name: 'New Child', code: 'X9', place: w.c1, shift: 'Shift 1', heldOn: '2026-12-24' }); await check(wrote); expect(await ok('GET', `sheets/${s.sheet_id}`)).toMatchObject({ status: 'finalized', learner_name: 'New Child', result: { correct: 23, blank: 2 } });
  });
  it('asks before a second copy of the same day replaces the first; the next day is a new one', async () => {
    const [p] = await ok('GET', 'pupils?q=A1'), b = id(), s = await scan(photo(key, 7), b, '2026-12-24'); const r = await call('POST', `batches/${b}`, { ref: p.ref, heldOn: '2026-12-24' }); expect(r.json.error.code).toBe('already_checked'); expect((await ok('GET', `sheets/${s.sheet_id}`)).named).toBe(false);
    await ok('POST', `batches/${b}`, { ref: p.ref, heldOn: '2026-12-25' }); await check(key); expect((await ok('GET', `reports/results?exam=${paper}`)).rows.filter((x: any) => x.code === 'A1')).toHaveLength(2);
  });
  it('keeps every centre to its own copies', async () => {
    who = other; expect((await ok('GET', 'places')).places).toHaveLength(1); expect(await ok('GET', 'pupils?q=A1')).toEqual([]); expect((await rows()).rows).toEqual([]); expect((await call('GET', `rows/${b1}`)).status).toBe(404); expect((await call('DELETE', `rows/${b1}`)).status).toBe(404); expect((await call('GET', `exams/${paper}`)).status).toBe(404); expect((await call('POST', `batches/${b1}`, { name: 'Thief', place: w.c2, heldOn: '2026-12-26' })).status).toBe(404);
    const b = id(); expect(await scan(photo(key, 9), b, '2026-12-26')).toMatchObject({ error_code: 'who_first' }); await ok('POST', `batches/${b}`, { ref: (await ok('GET', 'pupils?q=B1'))[0].ref, heldOn: '2026-12-26' }); await settled(); await check(key); expect((await rows()).rows).toMatchObject([{ name: 'Pupil B1', marks: 25, meta: { Centre: '040 Beta' } }]);
    for (const [m, u, body] of [['POST', 'exams', {}], ['POST', `exams/${paper}/publish`, {}]] as const) expect((await call(m, u, body)).status, u).toBe(403); who = w.owner; expect((await rows()).total).toBe(4);
  });
  it('finds a printed sum that was read wrong the first time, from the next copy', async () => {
    who = teacher; const e = await ok('GET', `exams/${paper}`), q = e.questions[2], wrong = String(Number(q.answer) + 30);
    await w.sql(`update mathscan.questions set answer='${wrong}', lines='["9","${Number(wrong) - 9}"]', prompt='9', proven=false where id='${q.id}'`); await w.sql(`update mathscan.exams set layout=jsonb_set(layout, '{own,0,tables,0,lines,2}', '[9,${Number(wrong) - 9}]') where id='${paper}'`);
    const b = id(); await ok('POST', `batches/${b}`, { ref: (await ok('GET', 'pupils?q=A2'))[0].ref, heldOn: '2026-12-27' }); await scan(photo(key, 31), b, '2026-12-27'); await check(key); expect((await ok('GET', `exams/${paper}`)).questions[2]).toMatchObject({ answer: q.answer, proven: true }); expect((await row(b)).marks).toBe(25); who = w.owner;
  });
}, 120_000);
