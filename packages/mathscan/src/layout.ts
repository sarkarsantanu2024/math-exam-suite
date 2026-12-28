import { A4 } from '@nexvora/print';
import type { Cell, Layout, Question, Region, Settings } from './types';

// A4 in points. The marker centres form the reference rectangle; every region is a fraction of it.
export const MARK = 26, EDGE = 24; // marker size and distance from paper edge: inside every printer's margin
const X0 = EDGE + MARK / 2, Y0 = EDGE + MARK / 2;
export const REF = { x: X0, y: Y0, w: A4.w - 2 * X0, h: A4.h - 2 * Y0 };
// 4x4_50 ArUco ids 0-3 (top-left, top-right, bottom-right, bottom-left), 1 = black
export const MARKERS = [
  ['111111', '101001', '110101', '111001', '111011', '111111'],
  ['111111', '111111', '100001', '101101', '101011', '111111'],
  ['111111', '111001', '111001', '111011', '100101', '111111'],
  ['111111', '101101', '101101', '110111', '110011', '111111'],
];
const BODY = { x: 34, top: 150, bottom: A4.h - 62, w: A4.w - 68 };
const CELL = { w: 19, h: 24, dot: 5 };

export type Placed = { no: number; page: number; x: number; y: number; w: number; h: number; cells: (Cell & { px: number; py: number })[]; dotAt: { x: number; y: number } | null };

export function answerWidth(s: Settings) {
  return (s.negative ? CELL.w + 3 : 0) + s.digits * CELL.w + (s.decimals ? CELL.dot + s.decimals * CELL.w : 0);
}

/** Places every question on A4 pages. Printing and scanning use this one result, so they cannot disagree. */
export function place(questions: Pick<Question, 'no' | 'prompt' | 'lines'>[], s: Settings): { layout: Layout; placed: Placed[] } {
  const aw = answerWidth(s), vertical = s.format === 'vertical' && questions.every((q) => q.lines?.length);
  const rows = Math.max(1, ...questions.map((q) => q.lines?.length ?? 1));
  // Mean digit width at 11pt is about 6.4pt.
  const promptW = Math.min(BODY.w - aw - 60, Math.max(...questions.map((q) => q.prompt.length)) * 6.4 + 12);
  const need = vertical ? Math.max(aw + 12, 62) : 24 + promptW + 14 + aw + 10;
  const cols = Math.max(1, Math.min(vertical ? 8 : 3, Math.floor(BODY.w / need)));
  const colW = BODY.w / cols;
  const lineChars = Math.max(1, Math.floor((BODY.w - aw - 60) / 6.4));
  const wraps = vertical ? 1 : Math.max(1, ...questions.map((q) => Math.ceil(q.prompt.length / lineChars)));
  const rowH = vertical ? 16 + rows * 13 + 8 + CELL.h + 14 : Math.max(CELL.h + 9, wraps * 14 + 12);
  const perCol = Math.floor((BODY.bottom - BODY.top) / rowH);
  if (perCol < 1) throw new Error('Too many rows in one column sum to fit on A4.');
  const perPage = perCol * cols;
  const placed = questions.map((q, i): Placed => {
    const page = Math.floor(i / perPage), k = i % perPage;
    // vertical sums read across; horizontal questions read down the column
    const col = vertical ? k % cols : Math.floor(k / perCol), row = vertical ? Math.floor(k / cols) : k % perCol;
    const x = BODY.x + col * colW, y = BODY.top + row * rowH;
    let cx = x + colW - aw - 10; const cy = vertical ? y + 16 + rows * 13 + 6 : y + (rowH - CELL.h) / 2;
    const cells: Placed['cells'] = []; let dotAt: Placed['dotAt'] = null;
    const add = (kind: Cell['kind']) => { cells.push({ kind, px: cx, py: cy, x: (cx - REF.x) / REF.w, y: (cy - REF.y) / REF.h, w: CELL.w / REF.w, h: CELL.h / REF.h }); cx += CELL.w; };
    if (s.negative) { add('sign'); cx += 3; }
    for (let d = 0; d < s.digits; d++) add('int');
    if (s.decimals) { dotAt = { x: cx + CELL.dot / 2, y: cy + CELL.h - 3 }; cx += CELL.dot; for (let d = 0; d < s.decimals; d++) add('frac'); }
    return { no: q.no, page, x, y, w: colW, h: rowH, cells, dotAt };
  });
  const regions: Region[] = placed.map((p) => ({ no: p.no, page: p.page, cells: p.cells.map(({ px: _x, py: _y, ...c }) => c) }));
  return { layout: { version: 1, pages: Math.ceil(questions.length / perPage), regions }, placed };
}

export const qrText = (token: string, page: number) => `MS1:${token}:${page}`;
export function parseQr(text: string | null): { token: string; page: number } | null {
  const m = /^MS1:([A-Za-z0-9_-]{8,40}):(\d{1,3})$/.exec(text ?? '');
  return m ? { token: m[1]!, page: Number(m[2]) } : null;
}
