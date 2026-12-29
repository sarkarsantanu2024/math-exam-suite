import { A4, BRAND, type Doc, finish, fit, fontFor, INK, newDoc, qr, RULE, SOFT } from '@nexvora/print';
import { EDGE, MARK, MARKERS, place, qrPlain, qrStudent, qrText } from './layout';
import type { Question, Settings } from './types';

function frame(doc: Doc, code: string) {
  const at = [[EDGE, EDGE], [A4.w - EDGE - MARK, EDGE], [A4.w - EDGE - MARK, A4.h - EDGE - MARK], [EDGE, A4.h - EDGE - MARK]] as const;
  const u = MARK / 6;
  doc.fillColor('#000');
  MARKERS.forEach((m, i) => m.forEach((row, r) => { for (let c = 0; c < 6; c++) if (row[c] === '1') doc.rect(at[i]![0] + c * u, at[i]![1] + r * u, u + 0.05, u + 0.05); }));
  doc.fill();
  qr(doc, code, A4.w - EDGE - MARK - 14 - 74, 26, 74);
}

export type SheetInput = { token: string; learner_name: string; learner_code: string; learner_meta: Record<string, string> };

/** named: name and own QR code on every sheet. separate: a student page, then plain sheets. students / plain: only one of the two; plain is a single set to photocopy. */
export type PrintStyle = 'named' | 'separate' | 'students' | 'plain';
/** Other paper carries the same sheet, scaled to fit and centred. The reader works from the four corner marks, so sheets of different sizes can be mixed. */
export const PAPERS = { a4: [A4.w, A4.h], legal: [612, 1008], letter: [612, 792], a3: [841.89, 1190.55] } as const; export type Paper = keyof typeof PAPERS;
/** The page on top of a student's plain answer sheets. The examiner scans it first. */
function studentPage(doc: Doc, org: string, title: string, level: string, s: SheetInput) {
  doc.addPage(); const m = 60, w = A4.w - 2 * m, c = { align: 'center' as const }, [group, ...rest] = level.split(', '), shift = Object.keys(s.learner_meta).find((k) => /shift/i.test(k)), more = Object.entries(s.learner_meta).filter(([k]) => k !== shift);
  fit(doc, org, m, 46, w, 13, { ...c, color: SOFT }); fit(doc, title, m, 65, w, 20, { ...c, bold: true }); if (rest.length) fit(doc, rest.join(', '), m, 92, w, 11, { ...c, color: SOFT });
  doc.fillColor('#000'); qr(doc, qrStudent(s.token, s.learner_code, s.learner_name), A4.w / 2 - 115, 122, 230); fit(doc, 'STUDENT PAGE: SCAN THIS FIRST', m, 366, w, 12, { ...c, bold: true });
  // shift and level are what the papers are sorted by, so they are the largest thing on the page
  const big = [...(shift ? [[shift, s.learner_meta[shift]!]] : []), ['Level', group!]] as [string, string][], top = 394, y0 = top + 84, y1 = y0 + big.length * 62 + 10;
  doc.rect(m, top, w, y1 - top + more.length * 24 + 12).lineWidth(0.8).stroke(INK); fit(doc, s.learner_name, m + 16, top + 14, w - 32, 26, { ...c, bold: true }); fit(doc, s.learner_code, m + 16, top + 48, w - 32, 22, { ...c, bold: true });
  big.forEach(([k, v], i) => { const y = y0 + i * 62; doc.rect(m + 16, y, w - 32, 54).fill('#111'); const same = v.toLowerCase().startsWith(k.toLowerCase()); if (!same) fit(doc, k, m + 32, y + 19, 80, 14, { color: '#fff' }); fit(doc, v, m + 112, y + 8, w - 224, 32, { ...c, bold: true, color: '#fff' }); });
  more.forEach(([k, v], i) => { const y = y1 + 6 + i * 24; fit(doc, k, m + 24, y, 110, 11, { color: SOFT }); fit(doc, v, m + 140, y, w - 164, 12, { bold: true }); });
  fit(doc, "Keep this page on top of the student's own answer sheets.", m, A4.h - 60, w, 10, { ...c, color: SOFT });
}

/** Answer sheets with printed questions. One learner after another; every page carries its own QR. */
export async function sheetsPdf(org: string, exam: { title: string; group_name: string; settings: Settings; blank_token?: string | null }, questions: Question[], sheets: SheetInput[], style: PrintStyle = 'named', paper: Paper = 'a4') {
  const s = exam.settings, { layout, placed } = place(questions, s), doc = newDoc({ title: exam.title });
  if (paper !== 'a4') { const [W, H] = PAPERS[paper], k = Math.min(W / A4.w, H / A4.h), add = doc.addPage.bind(doc); doc.addPage = () => add({ size: [W, H], margin: 0 }).transform(k, 0, 0, k, (W - A4.w * k) / 2, (H - A4.h * k) / 2); }
  const vertical = s.format === 'vertical' && questions.every((q) => q.lines?.length), byNo = new Map(questions.map((q) => [q.no, q]));
  const rows = Math.max(1, ...questions.map((q) => q.lines?.length ?? 1));
  doc.font('latin').fontSize(11); const promptW = Math.max(...questions.map((q) => doc.widthOfString(`${q.prompt} =`))); // keeps each number beside its question
  const plain = style !== 'named'; if (plain && !exam.blank_token) throw new Error('plain sheets need a code');
  for (const sheet of style === 'plain' ? [null] : sheets) { if (sheet && plain) studentPage(doc, org, exam.title, exam.group_name, sheet); if (style !== 'students') for (let page = 0; page < layout.pages; page++) {
    doc.addPage(); frame(doc, plain ? qrPlain(exam.blank_token!, page) : qrText(sheet!.token, page));
    const left = EDGE + MARK + 12, w = A4.w - left - EDGE - MARK - 14 - 74 - 14;
    fit(doc, org, left, 25, w, 9, { color: SOFT }); fit(doc, exam.title, left, 37, w, 15, { bold: true });
    const meta = [exam.group_name, `${questions.length} questions`, `${questions.reduce((t, q) => t + q.marks, 0)} marks`, s.minutes ? `${s.minutes} min` : ''].filter(Boolean).join('  ·  ');
    fit(doc, meta, left, 58, w, 9, { color: SOFT });
    doc.rect(left, 76, w, 28).lineWidth(0.8).stroke(INK);
    if (plain) { fit(doc, 'Name', left + 7, 84, 40, 9.5, { color: SOFT }); fit(doc, 'Roll no', left + w - 130, 84, 40, 9.5, { color: SOFT }); }
    else { fit(doc, sheet!.learner_name, left + 7, 81, w - 95, 12.5, { bold: true }); fit(doc, sheet!.learner_code, left + w - 84, 81, 77, 12.5, { bold: true, align: 'right' }); }
    if (!plain) fit(doc, Object.entries(sheet!.learner_meta).map(([k, v]) => `${k}: ${v}`).join('   '), left, 108, w, 8.5, { color: SOFT });
    const how = s.instructions || `Write one digit in each box with a dark pen or pencil.${s.negative ? ' Use the first box only for a minus sign.' : ''} Cross nothing out: erase, then write again.`;
    fit(doc, how, 34, 126, A4.w - 68, 8.5, { color: SOFT });
    doc.moveTo(34, 141).lineTo(A4.w - 34, 141).lineWidth(0.6).stroke(RULE);
    for (const p of placed.filter((x) => x.page === page)) {
      const q = byNo.get(p.no)!, first = p.cells[0]!, last = p.cells.at(-1)!;
      if (vertical) {
        fit(doc, `${q.no}`, p.x + 4, p.y + 1, 26, 9, { bold: true, color: SOFT });
        const right = last.px + last.w * (A4.w - 2 * (EDGE + MARK / 2)); // units column sits above the units box
        const top = p.y + 14 + (rows - q.lines!.length) * 13;
        q.lines!.forEach((l, i) => fit(doc, l.replace('-', '−'), p.x + 6, top + i * 13, right - p.x - 10, 11.5, { align: 'right' }));
        doc.moveTo(first.px - 2, first.py - 4).lineTo(right, first.py - 4).lineWidth(0.8).stroke(INK);
      } else {
        const tw = first.px - p.x - 34, midY = first.py + 5;
        fit(doc, `${q.no}`, Math.max(p.x + 2, first.px - 10 - Math.min(tw, promptW) - 24), midY + 1, 20, 9, { bold: true, color: SOFT });
        const t = /[=?:]$/.test(q.prompt.trim()) ? q.prompt : `${q.prompt} =`;
        doc.font(fontFor(t)).fontSize(11);
        if (doc.widthOfString(t) <= tw) fit(doc, t, p.x + 24, midY, tw, 11, { align: 'right' });
        else { doc.fontSize(9.5); const h = doc.heightOfString(t, { width: tw }); doc.fillColor(INK).text(t, p.x + 24, p.y + Math.max(2, (p.h - h) / 2), { width: tw, height: p.h - 3, ellipsis: true }); }
      }
      doc.lineWidth(0.6).strokeColor('#8d9a93');
      for (const c of p.cells) doc.rect(c.px, c.py, 19, 24);
      doc.stroke();
      if (p.dotAt) doc.circle(p.dotAt.x, p.dotAt.y, 1.4).fill(INK);
      if (s.negative) fit(doc, '±', first.px, first.py + 25, 19, 6, { align: 'center', color: SOFT });
    }
    fit(doc, `Page ${page + 1} of ${layout.pages}   ·   Keep the corner marks and the QR code clean. Staple only at the top left`, 80, A4.h - 44, A4.w - 160, 8, { align: 'center', color: SOFT });
  } }
  return finish(doc);
}

export type LearnerReport = { exam: string; group: string; date: string; name: string; code: string; meta: Record<string, string>; remarks: string | null; marks: number; max: number; grade: string };

/** Result cards: marks, full marks and grade. Five on a page, to be cut apart. */
export async function learnerPdf(org: string, list: LearnerReport[]) {
  const doc = newDoc({ title: 'Result cards' }), m = 40, w = A4.w - 2 * m, h = 140, step = h + 14;
  list.forEach((r, i) => {
    if (i % 5 === 0) doc.addPage(); const y = 32 + (i % 5) * step, side = 150, left = w - side - 34;
    doc.rect(m, y, w, h).lineWidth(0.8).stroke(INK); doc.rect(m, y, 6, h).fill(BRAND); doc.moveTo(m + w - side, y + 12).lineTo(m + w - side, y + h - 12).lineWidth(0.5).stroke(RULE);
    fit(doc, org, m + 20, y + 12, left, 9, { color: SOFT }); fit(doc, r.exam, m + 20, y + 25, left, 13, { bold: true }); fit(doc, [r.group, r.date].filter(Boolean).join('  ·  '), m + 20, y + 43, left, 9, { color: SOFT });
    fit(doc, r.name, m + 20, y + 63, left, 16, { bold: true }); fit(doc, [r.code, ...Object.entries(r.meta).filter(([, v]) => v).map(([k, v]) => (v.startsWith(k) ? v : `${k} ${v}`))].filter(Boolean).join('  ·  '), m + 20, y + 85, left, 9, { color: SOFT });
    if (r.remarks) doc.font(fontFor(r.remarks)).fontSize(9).fillColor(INK).text(r.remarks, m + 20, y + 103, { width: left, height: 26, ellipsis: true });
    const c = { align: 'center' as const }, x = m + w - side + 8; fit(doc, 'Marks', x, y + (r.grade ? 16 : 40), side - 16, 9, { ...c, color: SOFT }); fit(doc, `${r.marks} / ${r.max}`, x, y + (r.grade ? 29 : 54), side - 16, 22, { ...c, bold: true });
    if (r.grade) { fit(doc, 'Grade', x, y + 72, side - 16, 9, { ...c, color: SOFT }); fit(doc, r.grade, x, y + 85, side - 16, 26, { ...c, bold: true, color: BRAND }); }
  });
  return finish(doc);
}
