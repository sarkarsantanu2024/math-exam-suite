import type { Reading, Settings, Verdict } from './types';

/** Canonical decimal text, or null if it is not a number. Text based, so 0.1 + 0.2 problems cannot occur. */
export function canonical(input: string | null | undefined): string | null {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec((input ?? '').trim().replace(/[−–]/g, '-').replace(/,/g, ''));
  if (!m || (!m[2] && !m[3])) return null;
  const whole = (m[2] || '0').replace(/^0+(?=\d)/, ''), part = (m[3] ?? '').replace(/0+$/, '');
  const body = part ? `${whole}.${part}` : whole;
  return m[1] === '-' && body !== '0' ? `-${body}` : body;
}

export function fitsBoxes(answer: string, s: Pick<Settings, 'digits' | 'decimals' | 'negative'>): boolean {
  const c = canonical(answer);
  if (c === null) return false;
  const [whole, part = ''] = c.replace('-', '').split('.');
  return whole!.length <= s.digits && part.length <= s.decimals && (s.negative || !c.startsWith('-'));
}

/** Decide what may skip the human. Anything uncertain goes to review, never silently to right or wrong. */
export function classify(r: Reading, autoAccept: number): 'auto' | 'review' {
  return r.recognized && r.flags.length === 0 && r.confidence >= autoAccept ? 'auto' : 'review';
}

/** Rules only. Knows nothing about OCR. */
export function evaluate(expected: string, final: string | null, marks: number, negativeMark: number, unreadable = false): { verdict: Exclude<Verdict, 'pending'>; marks: number } {
  if (unreadable) return { verdict: 'unreadable', marks: 0 };
  if (final === null || final === '') return { verdict: 'blank', marks: 0 };
  return canonical(final) === canonical(expected) ? { verdict: 'correct', marks } : { verdict: 'wrong', marks: negativeMark ? -Math.abs(negativeMark) : 0 };
}

export function total(answers: { verdict: Verdict; marks: number }[], maxMarks: number) {
  const n = (v: Verdict) => answers.filter((a) => a.verdict === v).length;
  // Totals never go below zero, even with negative marking.
  const marks = Math.max(0, Math.round(answers.reduce((t, a) => t + a.marks, 0) * 100) / 100);
  const read = answers.length - n('marked'); // parts marked by a person say nothing about right and wrong sums
  return { correct: n('correct'), wrong: n('wrong'), blank: n('blank'), unreadable: n('unreadable'), marks, maxMarks,
    accuracy: read ? Math.round((n('correct') / read) * 10000) / 100 : 0 };
}
