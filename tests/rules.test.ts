import { canonical, classify, evaluate, fitsBoxes, generate, parseQr, place, qrText, total, DEFAULT_SETTINGS } from '@nexvora/mathscan';
import { can, checkBands, checkMarks, checkStudent, formatRoll, levelKey, parseDob, positionFor, ROLES } from '@suite/core';
import { describe, expect, it } from 'vitest';

describe('evaluation', () => {
  it('compares numbers exactly', () => { expect(['007', '7.0', ' 7 ', '−7', '-0', '.5', '1,250', 'x', '', '1.2.3'].map(canonical)).toEqual(['7', '7', '7', '-7', '0', '0.5', '1250', null, null, null]); });
  it('gives verdicts', () => { expect(evaluate('12', '12.0', 2, 0)).toEqual({ verdict: 'correct', marks: 2 }); expect(evaluate('12', '13', 2, 0.5)).toEqual({ verdict: 'wrong', marks: -0.5 }); expect(evaluate('12', null, 2, 0.5)).toEqual({ verdict: 'blank', marks: 0 }); expect(evaluate('0', null, 1, 0).verdict).toBe('blank'); expect(evaluate('12', '12', 2, 0, true).verdict).toBe('unreadable'); });
  it('never totals below zero', () => expect(total([{ verdict: 'wrong', marks: -1 }, { verdict: 'correct', marks: 0.5 }], 5).marks).toBe(0));
  it('sends anything doubtful to a person', () => { const r = { no: 1, recognized: true, blank: false, candidates: [], confidence: 0.96, flags: [] as string[], model_version: '' }; expect(classify(r, 0.95)).toBe('auto'); expect(classify({ ...r, confidence: 0.94 }, 0.95)).toBe('review'); expect(classify({ ...r, flags: ['gap'] }, 0.95)).toBe('review'); expect(classify({ ...r, recognized: false }, 0.95)).toBe('review'); });
  it('knows what fits the boxes', () => { const s = { digits: 3, decimals: 1, negative: false }; expect(['999', '1000', '-5', '1.5', '1.55'].map((a) => fitsBoxes(a, s))).toEqual([true, false, false, true, false]); });
});
describe('papers', () => {
  it('generates correct answers for every type', () => {
    for (const type of ['add_sub', 'add', 'multiply', 'divide', 'square', 'square5', 'near_base', 'by_11', 'complement'] as const) for (const q of generate({ type, count: 40, digits: 2, digits2: 1, rows: 5, marks: 1, seed: 5 })) {
      const js = q.prompt.replace(/−/g, '-').replace(/×/g, '*').replace(/÷/g, '/').replace(/(\d+)²/, '$1*$1'); expect(Function(`return ${js}`)(), q.prompt).toBe(Number(q.answer)); if (q.lines) expect(q.lines.reduce((t, l) => t + Number(l), 0)).toBe(Number(q.answer)); expect(Number(q.answer)).toBeGreaterThanOrEqual(0); } });
  it('keeps every box on the page and apart from the others', () => {
    for (const format of ['horizontal', 'vertical'] as const) for (const [digits, decimals, negative] of [[3, 0, false], [6, 2, true], [10, 0, false]] as const) {
      const qs = generate({ type: 'add_sub', count: 130, digits: 3, digits2: 1, rows: 8, marks: 1, seed: 1 }), { layout } = place(qs, { ...DEFAULT_SETTINGS, format, digits, decimals, negative }); expect(layout.regions.length).toBe(130);
      const boxes = layout.regions.flatMap((r) => r.cells.map((c) => ({ ...c, page: r.page }))); for (const b of boxes) { expect(b.x).toBeGreaterThan(0); expect(b.y).toBeGreaterThan(0.1); expect(b.x + b.w).toBeLessThan(1); expect(b.y + b.h).toBeLessThan(1); }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < Math.min(boxes.length, i + 60); j++) { const a = boxes[i]!, b = boxes[j]!; if (a.page === b.page) expect(a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6).toBe(true); } } });
  it('reads back its own QR text only', () => { expect(parseQr(qrText('abcDEF12-_9x', 2))).toEqual({ token: 'abcDEF12-_9x', page: 2 }); expect(parseQr('https://x')).toBeNull(); expect(parseQr(null)).toBeNull(); });
});
describe('grade tables', () => {
  const l45 = [[1, 128, 130], [2, 123, 127], [3, 118, 122], [4, 111, 117], [5, 101, 109]].map(([position, min, max]) => ({ position: position!, min: min!, max: max! }));
  it('accepts the printed Level 4 & 5 table and points out that 110 is missing', () => { const c = checkBands(l45, 130); expect(c.errors).toEqual([]); expect(c.warnings).toEqual(['Marks of 110 get no position.']); });
  it('rejects 101-100, overlaps and marks above the maximum', () => { expect(checkBands([{ position: 3, min: 101, max: 100 }], 130).errors[0]).toContain('runs backwards'); expect(checkBands([{ position: 1, min: 120, max: 130 }, { position: 2, min: 111, max: 120 }], 130).errors[0]).toContain('overlaps'); expect(checkBands([{ position: 1, min: 120, max: 131 }], 130).errors[0]).toContain('outside'); });
  it('finds positions at the edges', () => expect([130, 128, 127, 110, 101, 100].map((m) => positionFor(m, l45))).toEqual([1, 1, 2, null, 5, null]));
});
describe('imports', () => {
  const ref = { centres: new Map([['036', 'c1']]), levels: new Map([['l4', 'lv']]), shifts: new Map([['shift1', 's1']]), taken: new Set(['G-1']), onlyCentre: null }, ok = { name: 'Riya', roll: '', centre: '036', level: 'l-4', shift: '1', dob: '21/05/2016' };
  it('accepts a good row', () => { const r = checkStudent(ok, ref, new Set()); expect(r.errors).toEqual([]); expect(r.data).toMatchObject({ centre_id: 'c1', level_id: 'lv', shift_id: 's1', dob: '2016-05-21' }); });
  it('explains every problem', () => { const seen = new Set<string>(['G-2']), e = (o: object) => checkStudent({ ...ok, ...o }, ref, seen).errors.join(); expect(e({ name: '' })).toContain('Name'); expect(e({ centre: '999' })).toContain('999 is not known'); expect(e({ level: 'L - 9' })).toContain('not in the list'); expect(e({ roll: 'g-1' })).toContain('already used'); expect(e({ roll: 'G-2' })).toContain('repeated'); expect(e({ dob: '31/02/2016' })).toContain('not valid'); expect(checkStudent(ok, { ...ref, onlyCentre: 'zz' }, seen).errors.join()).toContain('another centre'); });
  it('checks marks', () => { const m = { regs: new Map([['G-1', { id: 'r', max: 130, level: 'L - 4' }]]) }, e = (roll: string, marks: string) => checkMarks({ roll, marks }, m, new Set()).errors; expect(e('g-1', '118')).toEqual([]); expect(e('G-1', '131')[0]).toContain('above the maximum'); expect(e('G-9', '1')[0]).toContain('not registered'); expect(e('G-1', 'abc')[0]).toContain('not valid'); expect(e('G-1', '-4')[0]).toContain('not valid'); });
  it('parses dates and rolls', () => { expect(parseDob('5-6-2015')).toBe('2015-06-05'); expect(parseDob('2099-01-01')).toBeNull(); expect(formatRoll('G-{n:3}', 7)).toBe('G-007'); expect(levelKey('L - 1')).toBe(levelKey('l-1')); });
});
it('permission map', () => { for (const r of Object.keys(ROLES)) expect(can(r, 'students.view')).toBe(true); expect(can('centre_admin', 'marks.enter')).toBe(false); expect(can('examiner', 'marks.adjust')).toBe(false); expect(can('viewer', 'students.edit')).toBe(false); expect(can('toString', 'students.view')).toBe(false); expect(can(null, 'students.view')).toBe(false); });
