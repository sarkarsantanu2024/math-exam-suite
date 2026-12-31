import { A4, finish, fit, INK, newDoc, qr, RULE, SOFT, type Doc } from '@nexvora/print';
import { randomBytes } from 'node:crypto';
import { orgLogo } from './brand';
import { AppError, db, need, prisma, Prisma, rateLimit, type Ctx } from './db';
import { hallFor, readExamDay } from './examday';
import { ordinal, type Band } from './grades';
import { gradeSets } from './marks';
import { themeOf } from './theme';
import { COLS, FROM, where, type Filters, type StudentRow } from './students';

const rowsFor = (ctx: Ctx, f: Filters, id: string | null, extra: Prisma.Sql) => db(ctx, async (tx) => ({ h: await tx.championships.findUniqueOrThrow({ where: { id: f.championship } }), day: await readExamDay(tx, f.championship),
  rows: await tx.$queryRaw<StudentRow[]>`select ${COLS} from ${FROM} where ${where(f)} and (${id}::uuid is null or g.id = ${id}::uuid) ${extra} order by c.code, l.sort_order, g.roll_no limit 2001` }));
const day = (d: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/** The company logo, read once per file and drawn inside a box. Returns the width used. */
async function logoFor(ctx: Ctx, doc: Doc) {
  const data = await orgLogo(ctx), img = data && (doc as any).openImage(data) as { width: number; height: number };
  return (x: number, y: number, w: number, h: number, centre = false) => { if (!img) return 0; const k = Math.min(w / img.width, h / img.height), iw = img.width * k, ih = img.height * k; doc.image(img as any, centre ? x + (w - iw) / 2 : x, y + (h - ih) / 2, { width: iw, height: ih }); return iw; };
}
/** Admit cards: four on an A4 page with cut lines, to save paper. */
export async function admitCards(ctx: Ctx, f: Filters, id: string | null) { need(ctx, 'documents.print');
  const { h, rows, day: plan } = await rowsFor(ctx, f, id, Prisma.sql`and g.status = 'approved'`), times = new Map(plan.shifts.map((s) => [s.shift_id, s])); if (!rows.length) throw new AppError('No approved students to print for.'); if (rows.length > 2000) throw new AppError('Print at most 2,000 cards at a time. Choose a centre, shift or level.');
  const doc = newDoc({ title: 'Admit cards' }), logo = await logoFor(ctx, doc), ch = A4.h / 4, m = 34;
  rows.forEach((r, i) => { const k = i % 4, y = k * ch; if (!k) doc.addPage(); if (k) doc.moveTo(12, y).lineTo(A4.w - 12, y).dash(3, { space: 4 }).lineWidth(0.5).stroke(SOFT).undash();
    const w = A4.w - 2 * m, mid = w - 112; doc.rect(m, y + 20, 5, ch - 40).fill(ctx.org.primary_color); const x = m + 18;
    const lw = logo(x, y + 19, 80, 32), hx = lw ? x + lw + 9 : x, hw = mid - 10 - (hx - x); fit(doc, ctx.org.name, hx, y + 20, hw, 10, { color: SOFT }); fit(doc, `${h.name} ${h.year}`, hx, y + 33, hw, 15, { bold: true }); fit(doc, 'ADMIT CARD', A4.w - m - 94, y + 22, 94, 11, { bold: true, align: 'right' });
    fit(doc, r.name, x, y + 60, mid - 10, 17, { bold: true });
    const cell = (cx: number, cy: number, cw: number, k2: string, v: string) => { fit(doc, k2, cx, cy, cw, 8, { color: SOFT }); fit(doc, v, cx, cy + 10, cw, 12, { bold: true }); }, q = (mid - 10) / 3;
    cell(x, y + 88, q - 8, 'Roll no', r.roll_no); cell(x + q, y + 88, q - 8, 'Level', r.level); cell(x + 2 * q, y + 88, q - 8, 'Shift', r.shift); cell(x, y + 118, q - 8, 'Date', day((times.get(r.shift_id)?.held_on ? new Date(times.get(r.shift_id)!.held_on!) : h.event_date)) || 'To be announced'); cell(x + q, y + 118, 2 * q - 8, 'Time', times.get(r.shift_id)?.text?.replace(/^\w{3} \d+ \w{3,4}, /, '') || 'To be announced'); const hall = hallFor(plan.halls, r.level_id, r.shift_id);
    cell(x, y + 148, (hall ? q * 2 : q * 3) - 8, 'Venue', [h.venue, h.address].filter(Boolean).join(', ') || 'To be announced'); if (hall) cell(x + 2 * q, y + 148, q - 8, 'Hall', [hall.name, hall.place].filter(Boolean).join(', ')); fit(doc, `Centre ${r.centre_code} ${r.centre}, ${r.zone}`, x, y + 178, mid, 8.5, { color: SOFT });
    qr(doc, `${r.roll_no}`, A4.w - m - 84, y + 48, 84); doc.moveTo(A4.w - m - 94, y + ch - 32).lineTo(A4.w - m, y + ch - 32).lineWidth(0.6).stroke(INK); fit(doc, 'Authorised signature', A4.w - m - 94, y + ch - 29, 94, 7.5, { align: 'center', color: SOFT }); });
  return finish(doc); }

/** Certificates: one A4 landscape page each, with a QR that opens the public check page. */
export async function certificates(ctx: Ctx, f: Filters, id: string | null) { need(ctx, 'documents.print');
  const { h, rows } = await rowsFor(ctx, f, id, Prisma.sql`and s.published_at is not null`); if (!rows.length) throw new AppError('Certificates can be printed after results are published.'); if (rows.length > 1000) throw new AppError('Print at most 1,000 certificates at a time.');
  const token = await db(ctx, async (tx) => { await tx.certificates.createMany({ data: rows.map((r) => ({ org_id: ctx.org.id, registration_id: r.id, token: randomBytes(9).toString('base64url') })), skipDuplicates: true }); return new Map((await tx.certificates.findMany({ where: { registration_id: { in: rows.map((r) => r.id) } } })).map((c) => [c.registration_id, c.token])); });
  const doc = newDoc({ title: 'Certificates', landscape: true }), logo = await logoFor(ctx, doc), W = A4.h, H = A4.w, col = ctx.org.primary_color, ink = themeOf(col).light.brand;
  for (const r of rows) { doc.addPage(); beads(doc, W, H, col);
    const c = (t: string, y: number, s: number, o: object = {}) => fit(doc, t, 120, y, W - 240, s, { align: 'center', ...o });
    const top = logo(W / 2 - 110, 22, 220, 46, true) ? 74 : 62; c(ctx.org.name, top, 16, { bold: true, color: ink }); c('Certificate of Achievement', 100, 32, { bold: true }); c('This certificate is awarded to', 166, 12, { color: SOFT }); c(r.name, 190, 34, { bold: true, min: 16 }); doc.moveTo(W / 2 - 170, 238).lineTo(W / 2 + 170, 238).lineWidth(0.8).stroke(RULE);
    c(r.position && r.position <= 10 ? `for securing ${ordinal(r.position)} position in Level ${r.level}` : `for taking part in Level ${r.level}`, 254, 16); c(`${h.name} ${h.year}`, 282, 14, { bold: true }); c(`Roll no ${r.roll_no}   ·   ${r.centre}, ${r.zone}`, 306, 10.5, { color: SOFT });
    qr(doc, `${process.env.APP_URL}/verify/${token.get(r.id)}`, W / 2 - 34, H - 178, 68); c('Scan to check this certificate', H - 104, 8, { color: SOFT });
    for (const [x, t] of [[110, 'Date'], [W - 270, 'Authorised signature']] as const) { doc.moveTo(x, H - 118).lineTo(x + 160, H - 118).lineWidth(0.7).stroke(INK); fit(doc, t, x, H - 112, 160, 9, { align: 'center', color: SOFT }); } fit(doc, day(h.event_date) || String(h.year), 110, H - 134, 160, 11, { align: 'center' }); }
  return finish(doc); }
/** Abacus rods down both sides instead of a stock border. */
function beads(doc: Doc, W: number, H: number, col: string) {
  for (const s of [0, 1]) for (let r = 0; r < 3; r++) { const x = s ? W - 34 - r * 22 : 34 + r * 22; doc.moveTo(x, 26).lineTo(x, H - 26).lineWidth(1).stroke(RULE);
    const lift = [2, 4, 1][r]!; const ys = [60 + (r % 2) * 26, ...[0, 1, 2, 3].map((k) => (k < lift ? 190 + k * 24 : H - 60 - (3 - k) * 24))]; ys.forEach((y, i) => doc.ellipse(x, y, 10, 9).fill(i ? col : '#c8452f')); }
  doc.moveTo(20, 140).lineTo(92, 140).moveTo(W - 92, 140).lineTo(W - 20, 140).lineWidth(3).stroke(INK);
}

/** The printed GRADE chart: tables side by side, as pinned up on exam day. */
export async function gradeChart(ctx: Ctx, championship: string) { need(ctx, 'reports.view');
  const sets = await gradeSets(ctx, championship); if (!sets.length) throw new AppError('No grade table has been set yet.');
  const { h, shifts } = await db(ctx, async (tx) => ({ h: await tx.championships.findUniqueOrThrow({ where: { id: championship } }), shifts: new Map((await tx.shifts.findMany()).map((s) => [s.id, s.name])) }));
  const doc = newDoc({ title: 'Grade chart' }), m = 34, gap = 20, w = (A4.w - 2 * m - gap) / 2, rh = 21, tall = (b: Band[]) => 24 + 20 + b.length * rh + 22; let y: [number, number] = [0, 0];
  const page = () => { doc.addPage(); fit(doc, ctx.org.name, m, 28, 300, 9.5, { color: SOFT }); fit(doc, `Grade chart: ${h.name} ${h.year}`, m, 41, A4.w - 2 * m, 16, { bold: true }); y = [76, 76]; }; page();
  for (const s of sets) { let c = y[0] <= y[1] ? 0 : 1; if (y[c]! + tall(s.bands) > A4.h - 30) { c = 1 - c; if (y[c]! + tall(s.bands) > A4.h - 30) { page(); c = 0; } }
    const x = m + c * (w + gap), y0 = y[c]!, lw = w * 0.32, mw = w * 0.42, bh = s.bands.length * rh; doc.rect(x, y0, w, 24).fill('#e3bd1c'); fit(doc, `GRADE${s.shift_id ? `  ·  ${shifts.get(s.shift_id)}` : ''}`, x, y0 + 6, w, 12, { bold: true, align: 'center' });
    doc.rect(x, y0 + 24, w, 20).fill('#d9e2ec'); fit(doc, 'LEVEL', x, y0 + 29, lw, 9, { align: 'center' }); fit(doc, 'MARKS', x + lw, y0 + 29, mw, 9, { align: 'center' }); fit(doc, 'RANK', x + lw + mw, y0 + 29, w - lw - mw, 9, { align: 'center' });
    s.bands.forEach((b, i) => { const ry = y0 + 44 + i * rh; doc.rect(x + lw, ry, w - lw, rh).fill(i % 2 ? '#f6dfc0' : '#cfe0c8'); fit(doc, `${b.min}-${b.max}`, x + lw, ry + 5, mw, 10.5, { align: 'center' }); fit(doc, ordinal(b.position).toUpperCase(), x + lw + mw, ry + 5, w - lw - mw, 10.5, { align: 'center', bold: true }); });
    const names = s.levels.map((l) => l.code), per = Math.max(1, Math.floor(bh / 13)), lines = names.length <= per ? names : [names.join(', ')]; lines.forEach((t, i) => fit(doc, t, x + 4, y0 + 44 + bh / 2 - (lines.length * 13) / 2 + i * 13, lw - 8, 10, { align: 'center', bold: true, min: 5 }));
    doc.lineWidth(0.7).strokeColor(INK).rect(x, y0, w, 44 + bh).moveTo(x + lw, y0 + 24).lineTo(x + lw, y0 + 44 + bh).moveTo(x + lw + mw, y0 + 24).lineTo(x + lw + mw, y0 + 44 + bh); for (let i = 0; i <= s.bands.length; i++) doc.moveTo(i ? x + lw : x, y0 + 44 + i * rh).lineTo(x + w, y0 + 44 + i * rh); doc.stroke(); y[c] = y0 + tall(s.bands); }
  return finish(doc); }

// ---- public, no login ----
export type PublicResult = { organisation: string; championship: string; year: number; student: string; roll_no: string; centre: string; level: string; marks: number; max_marks: number; position: number | null };
export async function publicResult(ip: string, slug: string, roll: string, dob: string) {
  await rateLimit(`lookup:${ip}`, 20, 600); await rateLimit(`lookup-roll:${slug}:${roll.toUpperCase().slice(0, 30)}`, 10, 600); // the second stops guessing birthdays from many addresses
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob)) || !roll.trim()) return [];
  return prisma.$queryRaw<PublicResult[]>`select organisation, championship, year, student, roll_no, centre, level, marks::float, max_marks::float, position from public_result_lookup(${slug}, ${roll}, ${dob}::date)`;
}
export async function verifyCertificate(ip: string, token: string) { await rateLimit(`verify:${ip}`, 60, 600); return (await prisma.$queryRaw<{ organisation: string; championship: string; student: string; level: string; position: number | null; issued_at: Date }[]>`select * from verify_certificate(${token})`)[0] ?? null; }
