import { A4, BRAND, type Doc, finish, fit, fontFor, INK, newDoc, qr, RED, RULE, SOFT } from '@nexvora/print';
import { EDGE, MARK, MARKERS, place, qrPlain, qrStudent, qrText } from './layout';
import { canonical } from './evaluate';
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

export type LearnerReport = { exam: string; group: string; date: string; name: string; code: string; meta: Record<string, string>; remarks: string | null;
  result: { marks: number; max: number; accuracy: number; correct: number; wrong: number; blank: number; unreadable: number };
  answers: { no: number; prompt: string; answer: string; final: string | null; verdict: string; marks: number }[] };

/** Individual results, each learner starting on a fresh page. */
export async function learnerPdf(org: string, list: LearnerReport[]) {
  const doc = newDoc({ title: 'Individual result' }), m = 40, w = A4.w - 2 * m;
  for (const r of list) {
    const head = () => { doc.addPage(); doc.rect(0, 0, A4.w, 8).fill(BRAND); fit(doc, org, m, 26, w, 10, { color: SOFT }); fit(doc, r.exam, m, 40, w, 17, { bold: true }); fit(doc, `${r.group}  ·  ${r.date}`, m, 63, w, 9.5, { color: SOFT }); };
    head();
    doc.rect(m, 84, w, 62).lineWidth(0.8).stroke(INK);
    fit(doc, r.name, m + 12, 93, w - 170, 15, { bold: true }); fit(doc, [r.code, ...Object.entries(r.meta).map(([k, v]) => `${k} ${v}`)].join('  ·  '), m + 12, 117, w - 170, 9, { color: SOFT });
    fit(doc, `${r.result.marks} / ${r.result.max}`, A4.w - m - 160, 91, 148, 21, { bold: true, align: 'right', color: BRAND }); fit(doc, `${r.result.accuracy}% correct`, A4.w - m - 160, 119, 148, 9.5, { align: 'right', color: SOFT });
    fit(doc, `Correct ${r.result.correct}     Wrong ${r.result.wrong}     Not answered ${r.result.blank}     Unreadable ${r.result.unreadable}`, m, 156, w, 10);
    let y0 = 178; const cols = 2, cw = (w - 14) / cols, rh = 15; let per = Math.floor((A4.h - 90 - y0) / rh), i = 0;
    while (i < r.answers.length) {
      for (let c = 0; c < cols; c++) {
        const slice = r.answers.slice(i, i + per); if (!slice.length) break; const x = m + c * (cw + 14);
        fit(doc, 'No', x, y0 - 13, 20, 7.5, { color: SOFT }); fit(doc, 'Question', x + 22, y0 - 13, 80, 7.5, { color: SOFT }); fit(doc, 'Written', x + cw - 118, y0 - 13, 44, 7.5, { color: SOFT, align: 'right' }); fit(doc, 'Answer', x + cw - 70, y0 - 13, 44, 7.5, { color: SOFT, align: 'right' });
        slice.forEach((a, k) => {
          const y = y0 + k * rh, bad = a.verdict === 'wrong' || a.verdict === 'unreadable';
          fit(doc, `${a.no}`, x, y, 20, 8.5, { color: SOFT }); fit(doc, a.prompt, x + 22, y, cw - 146, 8.5, { min: 5.5 });
          fit(doc, a.verdict === 'unreadable' ? 'unreadable' : a.final || '–', x + cw - 118, y, 44, 8.5, { align: 'right', color: bad ? RED : INK }); fit(doc, canonical(a.answer) ?? a.answer, x + cw - 70, y, 44, 8.5, { align: 'right' });
          const tx = x + cw - 16, ty = y + 6; doc.lineWidth(1.2);
          if (a.verdict === 'correct') doc.moveTo(tx, ty).lineTo(tx + 3, ty + 3).lineTo(tx + 9, ty - 4).stroke(BRAND);
          else if (bad) doc.moveTo(tx, ty - 3.5).lineTo(tx + 7, ty + 3.5).moveTo(tx + 7, ty - 3.5).lineTo(tx, ty + 3.5).stroke(RED);
          else doc.moveTo(tx, ty).lineTo(tx + 7, ty).stroke(SOFT);
          doc.moveTo(x, y + rh - 3).lineTo(x + cw, y + rh - 3).lineWidth(0.3).stroke(RULE);
        });
        i += slice.length;
      }
      if (i < r.answers.length) { head(); y0 = 104; per = Math.floor((A4.h - 90 - y0) / rh); }
    }
    if (r.remarks) { doc.font(fontFor(r.remarks)).fontSize(9.5).fillColor(INK).text(`Remarks: ${r.remarks}`, m, A4.h - 78, { width: w - 170, height: 40, ellipsis: true }); }
    doc.moveTo(A4.w - m - 140, A4.h - 52).lineTo(A4.w - m, A4.h - 52).lineWidth(0.6).stroke(INK); fit(doc, 'Examiner', A4.w - m - 140, A4.h - 48, 140, 8.5, { align: 'center', color: SOFT });
  }
  return finish(doc);
}
