import { canonical } from './evaluate';
import type { PaperAnswer, PaperTable } from './types';

/** Printed papers without codes. How the pages of a paper look, kept with the exam: the sums are what a scan is recognised by. */
export type OwnTable = { nos: number[]; lines: number[][] };
export type OwnPage = { tables: OwnTable[]; hand: number[] };
export type OwnLayout = { version: 1; pages: number; regions: []; own: OwnPage[] };

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Share of questions printed exactly alike. A few may be misread, so not all have to match. */
const alike = (t: PaperTable, o: OwnTable) => (t.questions.length === o.nos.length ? t.questions.filter((q, i) => same(q.lines, o.lines[i]!)).length / o.nos.length : 0);

export type Match = { exam: string; page: number; seen: number; of: number; answers: { no: number; read: PaperAnswer }[] };
/** Which paper and page is this? Null when none is close enough. */
export function matchPaper(tables: PaperTable[], papers: { id: string; layout: OwnLayout }[]): Match | null {
  let best: (Match & { score: number }) | null = null;
  for (const p of papers) p.layout.own.forEach((page, no) => {
    const free = new Set(tables), answers: Match['answers'] = []; let score = 0, seen = 0;
    for (const o of page.tables) { let top: PaperTable | null = null, s = 0.6; for (const t of free) { const x = alike(t, o); if (x >= s) { s = x; top = t; } } if (!top) continue; free.delete(top); seen++; score += s; top.questions.forEach((read, i) => answers.push({ no: o.nos[i]!, read })); }
    if (seen && (!best || score / page.tables.length > best.score)) best = { exam: p.id, page: no, seen, of: page.tables.length, answers, score: score / page.tables.length };
  });
  return best;
}

// Digits that children write alike.
const LOOK = new Set(['49', '17', '38', '56', '06', '08', '89', '35', '27', '12', '14', '69', '68', '07', '09', '58', '23', '39', '47', '79'].flatMap((p) => [p, p[1]! + p[0]!]));
/** Settled without a person: empty, clearly right, or wrong in every digit. About one digit in 200 is misread with full confidence, so a single different digit is never proof: a person looks, and nobody loses a mark to the reader. */
export function settle(r: PaperAnswer, expected: string): boolean {
  if (!r.text) return r.confidence >= 1 && !r.flags.length;
  const v = canonical(r.text), e = canonical(expected); if (v === null || e === null) return false;
  if (v === e) return r.confidence >= 0.5 && r.flags.every((f) => f === 'joined' || f === 'faint');
  return r.confidence >= 0.95 && !r.flags.length && v.length === e.length && v.length > 1 && [...v].every((c, i) => c !== e[i]) && [...v].some((c, i) => c !== e[i] && !LOOK.has(c + e[i]!));
}
export const sumOf = (lines: number[]) => String(lines.reduce((t, n) => t + n, 0));
/** '2026-12' for a monthly paper, the day for the others: the same paper can be used again next time. */
export const sittingOf = (cadence: string, day: string) => (cadence === 'monthly' ? day.slice(0, 7) : day);

export type Band = { position: number; min: number; max: number };
export type GradeTable = { /** group the table belongs to */ ref: string; level: string; shift: string | null; max: number; bands: Band[] };
export const nth = (n: number) => { const t = n % 100, u = n % 10; return n + (t > 10 && t < 14 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'); };
/** The table of a level, made to fit a paper with other full marks. With the same full marks it stays exactly as it is. */
export function fitBands(bands: Band[], from: number, to: number): Band[] {
  if (from === to || !from || !to) return bands.map((b) => ({ ...b }));
  const out: Band[] = []; let top = to;
  for (const b of [...bands].sort((x, y) => y.min - x.min)) { const min = Math.round((b.min * to) / from); if (min > top || min < 1) continue; out.push({ position: out.length + 1, min, max: top }); top = min - 1; }
  return out;
}
/** half: marks such as 95.5 count as 95, so no student falls between two ranges. */
export const gradeOf = (marks: number, bands: Band[], half = false) => { const at = (m: number) => bands.filter((b) => m >= b.min && m <= b.max).sort((a, b) => a.position - b.position)[0]?.position; const p = at(marks) ?? (half ? at(Math.floor(marks)) : undefined); return p ? nth(p) : ''; };
/** What is wrong with these ranges, in words. */
export function bandsProblem(bands: Band[], max: number): string | null {
  const l = [...bands].sort((a, b) => a.position - b.position);
  for (const [i, b] of l.entries()) { if (!(b.min >= 0 && b.max >= b.min && b.max <= max)) return `${nth(b.position)}: enter marks from low to high, at most ${max}.`; if (i && b.max >= l[i - 1]!.min) return `${nth(b.position)} overlaps ${nth(l[i - 1]!.position)}.`; }
  return null;
}
