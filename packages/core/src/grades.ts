/** Grade tables: marks ranges that earn a position. Safe to import in the browser. */
export type Band = { position: number; min: number; max: number };
export const ordinal = (n: number) => { const t = n % 100, u = n % 10; return n + (t > 10 && t < 14 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'); };

/** Errors stop saving. Warnings (such as marks between two ranges) are shown but allowed: some papers leave gaps on purpose. */
export function checkBands(bands: Band[], maxMarks: number): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [], sorted = [...bands].sort((a, b) => a.position - b.position);
  if (!bands.length) errors.push('Add at least one marks range.');
  if (bands.length > 20) errors.push('Use at most 20 positions.');
  for (const b of sorted) {
    if (![b.min, b.max].every(Number.isFinite)) errors.push(`${ordinal(b.position)}: enter both marks.`);
    else if (b.min > b.max) errors.push(`${ordinal(b.position)}: ${b.min}-${b.max} runs backwards.`);
    else if (b.min < 0 || b.max > maxMarks) errors.push(`${ordinal(b.position)}: ${b.min}-${b.max} goes outside 0-${maxMarks}.`);
  }
  if (new Set(bands.map((b) => b.position)).size !== bands.length) errors.push('Each position can appear once.');
  if (!errors.length) {
    if (sorted[0]!.max < maxMarks) warnings.push(`Marks above ${sorted[0]!.max} get no position.`);
    for (let i = 1; i < sorted.length; i++) {
      const up = sorted[i - 1]!, low = sorted[i]!;
      if (low.max >= up.min) errors.push(`${ordinal(low.position)} (${low.min}-${low.max}) overlaps ${ordinal(up.position)} (${up.min}-${up.max}).`);
      else if (up.min - low.max > 1) warnings.push(up.min - low.max === 2 ? `Marks of ${low.max + 1} get no position.` : `Marks ${low.max + 1} to ${up.min - 1} get no position.`);
    }
  }
  return { errors, warnings };
}
/** The same table for a paper with other full marks: 128-130 out of 130 becomes 79-80 out of 80. Ranges too small to survive are left out. */
export function fitBands(bands: Band[], from: number, to: number): Band[] {
  const out: Band[] = []; let top = to; if (from === to) return bands;
  for (const b of [...bands].sort((x, y) => y.min - x.min)) { const min = Math.round((b.min * to) / from); if (min > top || min < 1) continue; out.push({ position: out.length + 1, min, max: top }); top = min - 1; }
  return out;
}
export const positionFor = (marks: number, bands: Band[]) => bands.filter((b) => marks >= b.min && marks <= b.max).sort((a, b) => a.position - b.position)[0]?.position ?? null;
