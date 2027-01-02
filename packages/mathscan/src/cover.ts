import type { Details, Field, Pupil } from './types';

/** What is written on the page with the student's details, kept with the scan. */
export type Cover = { fields: Partial<Record<Field, string>>; /** these were not written clearly */ unclear: Field[]; /** printed full marks */ full: number | null; level: string | null };

// Characters that look alike in handwriting count as the same in a roll number.
const ALIKE: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, ''), letters = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, ''), rollKey = (s: string) => plain(s).replace(/[OQDILSBZG]/g, (c) => ALIKE[c]!);
/** 1 = the same, 0 = nothing in common. */
export function near(a: string, b: string): number {
  if (!a || !b) return 0; if (a === b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])); row = next; }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}
/** 'KIDS - 1', 'K-1' and 'K - 1' are one level, as are 'LEVEL 2' and 'L - 2'. */
const levelKey = (s: string) => plain(s).replace(/^KIDS?(?=\d)/, 'K').replace(/^LEVEL(?=\d)/, 'L').replace(/^VEDIC(?=\d)/, 'V');
export const levelIn = (texts: string[], levels: string[]) => { const at = new Map(levels.map((l) => [levelKey(l), l])); for (const t of texts) { const hit = at.get(levelKey(t)) ?? at.get(levelKey(t.replace(/^\W*(?:level|group|category|class)\W+(?=\S)/i, ''))); if (hit) return hit; } return null; };

export function coverOf(d: Pick<Details, 'fields' | 'texts'>, levels: string[]): Cover {
  const fields: Cover['fields'] = {}, unclear: Field[] = [];
  for (const [k, v] of Object.entries(d.fields) as [Field, { text: string; sure: number }][]) { const t = v.text.replace(/\s+/g, ' ').trim(); if (t) fields[k] = t.slice(0, 120); if (!t || v.sure < 0.6) unclear.push(k); }
  const full = d.texts.map((t) => (t.sure >= 0.7 ? /full\s*marks?\D{0,4}(\d{2,3})\b/i.exec(t.text)?.[1] : undefined)).find(Boolean);
  return { fields, unclear, full: full ? Number(full) : null, level: levelIn([fields.level ?? '', ...d.texts.map((t) => t.text)], levels) };
}

export type Guess = { /** certain enough to go on without asking */ sure: Pupil | null; /** the closest ones, best first */ maybe: Pupil[] };
/** Who in the list is this? Certain only when two details agree and nobody else comes close; otherwise a person chooses. */
export function guess(c: Cover, pupils: Pupil[]): Guess {
  const roll = rollKey(c.fields.roll ?? ''), name = letters(c.fields.name ?? ''), place = letters((c.fields.centre ?? '').replace(/\(.*/, '')).replace(/^MMA/, '');
  const list = pupils.map((p) => {
    const r = near(roll, rollKey(p.code)), n = near(name, letters(p.name)), m = near(place, letters((p.meta.Centre ?? '').replace(/^\S+\s/, '').replace(/\(.*/, '')).replace(/^MMA/, '')), l = c.level && p.meta.Level ? Number(c.level === p.meta.Level) : 0;
    const sure = (r === 1 && n >= 0.7) || (n >= 0.85 && (m >= 0.7 || r >= 0.7) && r >= (roll ? 0.5 : 0)) || (r === 1 && roll.length >= 3 && !name && m >= 0.7);
    return { p, sure, score: 0.5 * r + 0.35 * n + 0.1 * m + 0.05 * l, hint: r >= 0.75 || n >= 0.6 };
  }).sort((a, b) => b.score - a.score);
  const [a, b] = list; return { sure: a?.sure && (!b || a.score - b.score >= 0.08 || (!b.sure && a.score > b.score)) ? a.p : null, maybe: list.filter((x) => x.hint).slice(0, 5).map((x) => x.p) };
}
