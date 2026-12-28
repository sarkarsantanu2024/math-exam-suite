import type { Question } from './types';

/** Question generators. Deterministic for a seed, so a paper can be reproduced. */
export const GENERATORS = {
  add_sub: { label: 'Abacus: add and subtract', vertical: true, rows: true, hint: 'Column sums. Running total never goes below zero.' },
  add: { label: 'Addition', vertical: true, rows: true, hint: 'Column addition.' },
  multiply: { label: 'Multiplication', vertical: false, rows: false, hint: 'First number × second number.' },
  divide: { label: 'Division (exact)', vertical: false, rows: false, hint: 'Always divides without remainder.' },
  square: { label: 'Vedic: squares', vertical: false, rows: false, hint: 'n²' },
  square5: { label: 'Vedic: squares ending in 5', vertical: false, rows: false, hint: 'Ekadhikena Purvena' },
  near_base: { label: 'Vedic: multiply near a base', vertical: false, rows: false, hint: 'Nikhilam: both numbers close to 10, 100 or 1000' },
  by_11: { label: 'Vedic: multiply by 11', vertical: false, rows: false, hint: 'n × 11' },
  complement: { label: 'Vedic: subtract from a base', vertical: false, rows: false, hint: 'All from 9 and the last from 10' },
} as const;
export type GeneratorKey = keyof typeof GENERATORS;
export type GenerateSpec = { type: GeneratorKey; count: number; digits: number; digits2: number; rows: number; marks: number; seed: number };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function generate(spec: GenerateSpec, startNo = 1): Question[] {
  const rand = rng(spec.seed), int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const num = (d: number) => int(d === 1 ? 1 : 10 ** (d - 1), 10 ** d - 1);
  const seen = new Set<string>(), out: Question[] = [];
  const make = (): { prompt: string; lines: string[] | null; answer: number } => {
    const a = num(spec.digits), b = num(spec.digits2);
    switch (spec.type) {
      case 'add_sub': case 'add': {
        const terms = [num(spec.digits)]; let sum = terms[0]!;
        while (terms.length < spec.rows) {
          const v = num(spec.digits), minus = spec.type === 'add_sub' && rand() < 0.45 && v <= sum;
          terms.push(minus ? -v : v); sum += minus ? -v : v;
        }
        const lines = terms.map((t, i) => (t < 0 ? `-${-t}` : i ? `${t}` : `${t}`));
        return { prompt: terms.map((t, i) => (i === 0 ? `${t}` : t < 0 ? ` − ${-t}` : ` + ${t}`)).join(''), lines, answer: sum };
      }
      case 'multiply': return { prompt: `${a} × ${b}`, lines: null, answer: a * b };
      case 'divide': return { prompt: `${a * b} ÷ ${b}`, lines: null, answer: a };
      case 'square': return { prompt: `${a}²`, lines: null, answer: a * a };
      case 'square5': { const n = Math.floor(a / 10) * 10 + 5; return { prompt: `${n}²`, lines: null, answer: n * n }; }
      case 'near_base': { const base = 10 ** spec.digits, w = Math.max(3, Math.floor(base * 0.12)); const x = base - int(1, w), y = base + (rand() < 0.5 ? -1 : 1) * int(1, w); return { prompt: `${x} × ${y}`, lines: null, answer: x * y }; }
      case 'by_11': return { prompt: `${a} × 11`, lines: null, answer: a * 11 };
      case 'complement': { const base = 10 ** (spec.digits + 0); return { prompt: `${base} − ${a}`, lines: null, answer: base - a }; }
    }
  };
  for (let tries = 0; out.length < spec.count && tries < spec.count * 60; tries++) {
    const q = make();
    if (seen.has(q.prompt) && tries < spec.count * 40) continue; // allow repeats only when the range is exhausted
    seen.add(q.prompt);
    out.push({ no: startNo + out.length, prompt: q.prompt, lines: q.lines, answer: String(q.answer), marks: spec.marks });
  }
  return out;
}
