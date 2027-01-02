import { canonical } from './evaluate';
import type { PaperAnswer, PaperTable } from './types';

/** Printed papers without codes. How the pages of a paper look, kept with the exam: the sums are what a scan is recognised by. */
export type OwnTable = { nos: number[]; lines: number[][] };
export type OwnPage = { tables: OwnTable[]; hand: number[] };
export type OwnLayout = { version: 1; pages: number; regions: []; own: OwnPage[] };

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** How a table lies on a known one: from which question it starts, and how many are printed exactly alike. A few may be misread, so not all have to match. A table cut by the picture shows only some of the questions. */
function lay(t: PaperTable, o: OwnTable): { from: number; hits: number; part: number } | null {
  const n = t.questions.length, m = o.nos.length; let best: { from: number; hits: number; part: number } | null = null;
  for (let from = n === m && !t.cut ? 0 : 3 - n; from <= (n === m && !t.cut ? 0 : m - 3); from++) { let hits = 0, of = 0; t.questions.forEach((q, i) => { const l = o.lines[from + i]; if (!l) return; of++; if (same(q.lines, l)) hits++; }); if (hits >= Math.min(3, m) && (!best || hits > best.hits)) best = { from, hits, part: hits / Math.max(of, t.cut ? 0 : Math.min(n, m)) }; }
  return best && best.part >= (n === m && !t.cut ? 0.6 : 0.75) ? best : null;
}
/** The student came to the same sum as the printed numbers: they were read right. */
export const agrees = (q: PaperAnswer) => q.lines.length > 1 && q.confidence >= 0.95 && !q.flags.length && canonical(q.text) === sumOf(q.lines);
/** Good enough to take as a new paper: most of its printed sums were read clearly. */
export const legible = (t: PaperTable) => t.questions.length >= 3 && t.questions.filter((q) => q.lines.length > 1 && q.sure >= 0.9).length >= t.questions.length / 2;
const like = (t: PaperTable, o: OwnTable) => t.questions.filter((q) => o.lines.some((l) => same(l, q.lines))).length / t.questions.length;

export type Match = { exam: string; /** the page most of it is from */ page: number; answers: { no: number; page: number; read: PaperAnswer }[]; /** whole tables on the picture that this paper does not have */ extra: number[] };
/** Which paper is this, and which of its questions does the picture show? A picture may show any part of a paper, also parts of two pages. Null when no paper is close enough. */
export function matchPaper(tables: PaperTable[], papers: { id: string; layout: OwnLayout }[]): Match | null {
  let best: (Match & { hits: number; share: number }) | null = null;
  for (const p of papers) {
    const got = new Map<number, { no: number; page: number; read: PaperAnswer }>(), extra: number[] = [], per = new Map<number, number>(); let hits = 0, all = 0;
    p.layout.own.forEach((g) => g.tables.forEach((o) => { all += o.nos.length; }));
    tables.forEach((t, i) => {
      let top: { from: number; hits: number; page: number; o: OwnTable } | null = null, near = 0;
      p.layout.own.forEach((g, page) => g.tables.forEach((o) => { near = Math.max(near, like(t, o)); const x = lay(t, o); if (x && (!top || x.hits > top.hits)) top = { ...x, page, o }; }));
      if (!top) { if (!t.cut && near < 0.25 && legible(t)) extra.push(i); return; }
      const { o, from, page, hits: h } = top as { from: number; hits: number; page: number; o: OwnTable }; hits += h; per.set(page, (per.get(page) ?? 0) + h);
      t.questions.forEach((read, j) => { const no = o.nos[from + j]; if (no !== undefined && (got.get(no)?.read.confidence ?? -1) < read.confidence) got.set(no, { no, page, read }); });
    });
    const share = all ? hits / all : 0;
    if (hits && (!best || hits > best.hits || (hits === best.hits && share > best.share))) best = { exam: p.id, page: [...per].sort((x, y) => y[1] - x[1])[0]![0], answers: [...got.values()].sort((x, y) => x.no - y.no), extra, hits, share };
  }
  return best && { exam: best.exam, page: best.page, answers: best.answers, extra: best.extra };
}

type Read = { text: string; confidence: number; flags: string[] };
/** Writing nobody has to look at twice, or clearly nothing written. */
export const clear = (r: Read) => !r.flags.length && (r.text ? r.confidence >= 0.95 && canonical(r.text) !== null : r.confidence >= 1);
/** The same answer on two pictures. What a person decided stays. Two clear readings that differ are never settled here: a person is asked. */
export function join(old: Read & { auto: boolean; decided: boolean }, now: Read, expected: string): 'keep' | 'take' | 'ask' {
  if (old.decided || old.flags.includes('differs')) return 'keep';
  if (canonical(old.text || '') === canonical(now.text || '') && !old.text === !now.text) return !old.auto && (settle(now, expected) || now.confidence > old.confidence) ? 'take' : 'keep';
  if ((clear(old) || old.auto) && (clear(now) || settle(now, expected))) return 'ask';
  return !old.auto && (settle(now, expected) || now.confidence > old.confidence) ? 'take' : 'keep';
}

// Digits that children write alike.
const LOOK = new Set(['49', '17', '38', '56', '06', '08', '89', '35', '27', '12', '14', '69', '68', '07', '09', '58', '23', '39', '47', '79'].flatMap((p) => [p, p[1]! + p[0]!]));
/** Settled without a person: empty, clearly written and right, or clearly wrong in every digit. Unclear writing is always shown to a person, also when it looks like the right answer. About one digit in 200 is misread with full confidence, so a single different digit is never proof: a person looks, and nobody loses a mark to the reader. */
export function settle(r: Pick<PaperAnswer, 'text' | 'confidence' | 'flags'>, expected: string): boolean {
  if (!r.text) return r.confidence >= 1 && !r.flags.length;
  const v = canonical(r.text), e = canonical(expected); if (v === null || e === null) return false;
  if (v === e) return r.confidence >= 0.95 && r.flags.every((f) => f === 'joined');
  return r.confidence >= 0.95 && !r.flags.length && v.length === e.length && v.length > 1 && [...v].every((c, i) => c !== e[i]) && [...v].some((c, i) => c !== e[i] && !LOOK.has(c + e[i]!));
}
/** What kind of copy it is. Class and homework copies count per day, like a daily paper. Championship: the marks go to the results of the championship; only for the head office. */
export const CUP = 'championship';
export const COPIES = { championship: 'Championship', class: 'Class copy', homework: 'Homework copy', daily: 'Daily paper', monthly: 'Monthly exam', exam: 'Other exam' } as const;
export const sumOf = (lines: number[]) => String(lines.reduce((t, n) => t + n, 0));
/** '2026-12' for a monthly paper, the day for the others: the same paper can be used again next time. */
export const sittingOf = (cadence: string, day: string) => (cadence === CUP ? '' : cadence === 'monthly' ? day.slice(0, 7) : day);

export type Band = { position: number; min: number; max: number };
export type GradeTable = { /** group the table belongs to */ ref: string; /** the championship ranks this level by highest marks, so the table is for class copies only */ classOnly?: boolean; level: string; shift: string | null; max: number; bands: Band[] };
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
