import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { FONTS } from './fonts';
import type { Table } from './table';

export const A4 = { w: 595.28, h: 841.89 };
export type Doc = InstanceType<typeof PDFDocument>;
export const INK = '#1b2622', SOFT = '#5c6b64', RULE = '#c9d2cc', BRAND = '#17594a', RED = '#b3261e';

export function newDoc(opts: { landscape?: boolean; title: string }): Doc {
  const doc = new PDFDocument({ size: 'A4', layout: opts.landscape ? 'landscape' : 'portrait', margin: 0, autoFirstPage: false, compress: true, info: { Title: opts.title, Producer: 'Exam Suite' } });
  for (const [name, data] of Object.entries(FONTS)) doc.registerFont(name, Buffer.from(data, 'base64'));
  return doc;
}
export async function finish(doc: Doc): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  return new Promise((ok, bad) => { doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => ok(new Uint8Array(Buffer.concat(chunks)))); doc.on('error', bad); doc.end(); });
}
/** Picks a font by script so Bengali and Hindi names print correctly. */
export function fontFor(text: string, bold = false) {
  const w = bold ? '-bold' : '';
  return /[\u0980-\u09ff]/.test(text) ? 'bengali' + w : /[\u0900-\u097f]/.test(text) ? 'devanagari' + w : 'latin' + w;
}
/** Splits text so each script uses its own font; digits and punctuation always use Inter. */
function runs(text: string, bold: boolean) {
  return (text.match(/[\u0980-\u09ff\u200c\u200d]+(?:\s+[\u0980-\u09ff]+)*|[\u0900-\u097f\u200c\u200d]+(?:\s+[\u0900-\u097f]+)*|[^\u0900-\u09ff]+/g) ?? []).map((t) => ({ t, font: fontFor(t, bold) }));
}
export function widthOf(doc: Doc, text: string, size: number, bold: boolean) { return runs(text, bold).reduce((w, r) => w + doc.font(r.font).fontSize(size).widthOfString(r.t), 0); }
/** One line, shrunk to fit and then cut with an ellipsis. Never overflows its box. */
export function fit(doc: Doc, text: string, x: number, y: number, w: number, size: number, o: { bold?: boolean; align?: 'left' | 'right' | 'center'; color?: string; min?: number } = {}) {
  const bold = !!o.bold, min = o.min ?? size * 0.75; let t = String(text ?? ''), s = size, tw = widthOf(doc, t, s, bold);
  while (tw > w && s > min) tw = widthOf(doc, t, (s -= 0.25), bold);
  if (tw > w) { const parts = [...new Intl.Segmenter().segment(t)].map((g) => g.segment); while (parts.length > 1 && tw > w) { parts.pop(); tw = widthOf(doc, (t = parts.join('') + '…'), s, bold); } }
  let cx = x + (o.align === 'right' ? w - tw : o.align === 'center' ? (w - tw) / 2 : 0); const base = y + s * 0.97; // shared baseline across fonts
  for (const r of runs(t, bold)) { doc.font(r.font).fontSize(s).fillColor(o.color ?? INK).text(r.t, cx, base, { lineBreak: false, baseline: 'alphabetic' }); cx += doc.widthOfString(r.t); }
}

export function qr(doc: Doc, text: string, x: number, y: number, size: number) {
  const q = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules, m = size / q.size;
  for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.get(r, c)) doc.rect(x + c * m, y + r * m, m + 0.05, m + 0.05);
  doc.fill('#000');
}

const PRINT = { m: 34 };
/** Any table on A4: portrait when it fits, otherwise landscape, then columns are squeezed and cells wrap. Header repeats. */
export async function tablePdf(org: string, t: Table) {
  const probe = newDoc({ title: t.title }); probe.addPage();
  const sample = t.rows.slice(0, 400), size = 8.5;
  probe.font('latin').fontSize(size);
  const natural = t.columns.map((c) => Math.min(190, Math.max(24, ...[c.label, ...sample.map((r) => String(r[c.key] ?? ''))].map((v) => widthOf(probe, v, size, false)))) + 11);
  probe.end(); probe.resume();
  const want = natural.reduce((a, b) => a + b, 0), landscape = want > A4.w - 2 * PRINT.m;
  const W = (landscape ? A4.h : A4.w), H = (landscape ? A4.w : A4.h), inner = W - 2 * PRINT.m;
  const k = inner / want, widths = natural.map((n) => n * k), fs = Math.max(6, Math.min(size, size * Math.max(k, 0.7)));
  const doc = newDoc({ landscape, title: t.title }); let y = 0, page = 0;
  const header = () => {
    doc.addPage(); page++;
    fit(doc, org, PRINT.m, 26, inner * 0.6, 9, { color: SOFT }); fit(doc, t.title, PRINT.m, 38, inner * 0.7, 14, { bold: true });
    fit(doc, t.subtitle ?? '', PRINT.m, 57, inner, 8.5, { color: SOFT }); fit(doc, `Page ${page}`, W - PRINT.m - 80, 26, 80, 9, { align: 'right', color: SOFT });
    y = 74; doc.rect(PRINT.m, y, inner, 18).fill('#e6ede8'); let x = PRINT.m;
    t.columns.forEach((c, i) => { fit(doc, c.label, x + 4, y + 4, widths[i]! - 8, fs, { bold: true, align: c.num ? 'right' : 'left', min: 5 }); x += widths[i]!; });
    y += 18;
  };
  header();
  for (const r of t.rows) {
    const cells = t.columns.map((c) => String(r[c.key] ?? ''));
    const hs = cells.map((v, i) => { doc.font('latin').fontSize(fs); return fontFor(v) !== 'latin' ? fs * 1.3 : Math.min(doc.heightOfString(v || ' ', { width: widths[i]! - 8 }), fs * 4.6); });
    const h = Math.max(...hs) + 6;
    if (y + h > H - 34) header();
    let x = PRINT.m;
    t.columns.forEach((c, i) => {
      const v = cells[i]!; if (fontFor(v) !== 'latin') fit(doc, v, x + 4, y + 3, widths[i]! - 8, fs, { align: c.num ? 'right' : 'left' }); else doc.font('latin').fontSize(fs).fillColor(INK).text(v, x + 4, y + 3, { width: widths[i]! - 8, height: h - 4, align: c.num ? 'right' : 'left', ellipsis: true }); x += widths[i]!;
    });
    y += h; doc.moveTo(PRINT.m, y).lineTo(W - PRINT.m, y).lineWidth(0.4).stroke(RULE);
  }
  if (!t.rows.length) fit(doc, 'No rows for this filter.', PRINT.m, y + 10, inner, 10, { color: SOFT });
  return finish(doc);
}

