// Measures the reader on simulated phone photos and flat scans, filled with real handwritten digits it was not trained on.
// Usage: pnpm bench [sheets per mode] [scan|photo]. This is NOT your students' handwriting: repeat with real sheets before trusting auto-accept.
import { canonical, classify, DEFAULT_SETTINGS, generate, httpOcr, parseCode, place, type Reading } from '@nexvora/mathscan';
import { sheetsPdf } from '../packages/mathscan/src/pdf';
import { fill, startOcr } from '../tests/ocr';
const N = Number(process.argv[2] ?? 12), proc = await startOcr(process.argv[3] === 'photo' ? 8195 : 8193, 'bench'), ocr = httpOcr(`http://127.0.0.1:${process.argv[3] === 'photo' ? 8195 : 8193}`, 'bench');
try {
  for (const mode of (process.argv[3] ? [process.argv[3]] : ['scan', 'photo']) as ('scan' | 'photo')[]) for (const kind of ['whole numbers', 'minus and decimals'] as const) {
    const s = kind === 'whole numbers' ? { ...DEFAULT_SETTINGS, digits: 4 } : { ...DEFAULT_SETTINGS, digits: 3, decimals: 2, negative: true }, qs = generate({ type: 'multiply', count: 30, digits: 2, digits2: 2, rows: 3, marks: 1, seed: 9 }), { layout } = place(qs, s);
    const sheets = Array.from({ length: N }, (_, i) => ({ token: `benchmark-${i}`, learner_name: `Test ${i}`, learner_code: `T-${i}`, learner_meta: {} })), pdf = await sheetsPdf('Benchmark', { title: 'Benchmark', group_name: 'L - 4', settings: s }, qs, sheets);
    const answers = sheets.map(() => Object.fromEntries(qs.filter(() => Math.random() > 0.08).map((q) => [q.no, kind === 'whole numbers' ? String(Math.floor(Math.random() * 10 ** (1 + Math.floor(Math.random() * 4)))) : `${Math.random() < 0.4 ? '-' : ''}${1 + Math.floor(Math.random() * 998)}${Math.random() < 0.6 ? `.${1 + Math.floor(Math.random() * 9)}${Math.floor(Math.random() * 10)}` : ''}`]))) as Record<string, string>[];
    const imgs = fill(pdf, layout.regions, sheets.map((_, i) => ({ index: i, page: 0, answers: answers[i]! })), mode, 5); let found = 0, n = 0, right = 0, auto = 0, autoWrong = 0; const flags: Record<string, number> = {}, misses: string[] = [], t = Date.now();
    for (const [i, img] of imgs.entries()) { let read: Reading[]; try { const l = await ocr.locate(img); if (parseCode(l.qr)?.token !== `benchmark-${i}`) throw new Error(`wrong QR ${l.qr}`); found++; read = await ocr.read(l.image, layout.regions); } catch (e: any) { console.log('  page', i, e.message); continue; }
      for (const r of read) { const want = canonical(answers[i]![r.no] ?? '') ?? '', got = r.blank ? '' : (canonical(r.candidates[0]?.value) ?? '?'); n++; if (got === want) right++; if (classify(r, DEFAULT_SETTINGS.autoAccept) === 'auto') { auto++; if (got !== want) { autoWrong++; misses.push(`${want || 'blank'}→${got || 'blank'} ${r.confidence}`); } } for (const f of r.flags) flags[f] = (flags[f] ?? 0) + 1; } }
    console.log(`${mode.padEnd(5)} ${kind.padEnd(18)} pages ${found}/${N}  answers right ${(100 * right / n).toFixed(1)}%  accepted without review ${(100 * auto / n).toFixed(1)}%  wrong among accepted ${autoWrong}/${auto}  ${((Date.now() - t) / N / 1000).toFixed(2)}s/page  flags ${JSON.stringify(flags)}${misses.length ? `\n      accepted but wrong: ${misses.join(', ')}` : ''}`);
  }
} finally { proc.kill(); process.exit(0); }
