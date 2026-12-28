import { readSheet, tablesXlsx } from '@nexvora/print';
import { AppError, audit, db, need, Prisma, type Ctx, type Tx } from './db';
import { recompute } from './marks';
import { ADMINS, notify } from './notify';
import { isCentre } from './permissions';
import { levelKey } from './setup';
import { nextRolls } from './students';

export type Kind = 'students' | 'marks';
const COLS: Record<Kind, { key: string; label: string; names: string[]; required?: boolean; sample: string }[]> = {
  students: [
    { key: 'name', label: 'Name', names: ['name', 'studentname', 'student'], required: true, sample: 'Riya Sen' }, { key: 'roll', label: 'Roll no', names: ['rollno', 'roll', 'rollnumber'], sample: '' },
    { key: 'centre', label: 'Centre code', names: ['centrecode', 'centercode', 'centre', 'center', 'code'], required: true, sample: '036' }, { key: 'level', label: 'Level', names: ['level'], required: true, sample: 'L - 4' }, { key: 'shift', label: 'Shift', names: ['shift'], required: true, sample: 'Shift 1' },
    { key: 'dob', label: 'Date of birth', names: ['dateofbirth', 'dob', 'birthdate'], sample: '2016-05-21' }, { key: 'guardian', label: 'Guardian name', names: ['guardianname', 'guardian', 'parent', 'fathername'], sample: 'A. Sen' }, { key: 'phone', label: 'Guardian phone', names: ['guardianphone', 'phone', 'mobile'], sample: '9800000000' }],
  marks: [{ key: 'roll', label: 'Roll no', names: ['rollno', 'roll', 'rollnumber'], required: true, sample: 'G-001' }, { key: 'marks', label: 'Marks', names: ['marks', 'obtainedmarks', 'mark', 'score'], required: true, sample: '118' }],
};
export const importTemplate = (kind: Kind) => tablesXlsx([{ title: kind === 'students' ? 'Students' : 'Marks', columns: COLS[kind], rows: [Object.fromEntries(COLS[kind].map((c) => [c.key, c.sample]))] }]);

export type StudentRef = { centres: Map<string, string>; levels: Map<string, string>; shifts: Map<string, string>; taken: Set<string>; onlyCentre: string | null };
export type MarksRef = { regs: Map<string, { id: string; max: number; level: string }>; };
/** Accepts 2016-05-21, 21/05/2016 and 21-5-2016 (day first, as written in India). */
export function parseDob(s: string): string | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(s), b = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s), [y, m, d] = a ? [a[1], a[2], a[3]] : b ? [b[3], b[2]!.padStart(2, '0'), b[1]!.padStart(2, '0')] : [];
  if (!y) return null; const iso = `${y}-${m}-${d}`, t = new Date(iso + 'T00:00:00Z'); return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === iso && +t < Date.now() && Number(y) > 1920 ? iso : null;
}
/** Pure row checks, unit tested. `seen` catches repeats inside the file. */
export function checkStudent(r: Record<string, string>, ref: StudentRef, seen: Set<string>) {
  const errors: string[] = [], centre = ref.centres.get((r.centre ?? '').toUpperCase()), level = ref.levels.get(levelKey(r.level ?? '')), sk = (r.shift ?? '').toLowerCase().replace(/\s/g, ''), shift = ref.shifts.get(sk) ?? ref.shifts.get('shift' + sk), roll = (r.roll ?? '').toUpperCase();
  if ((r.name ?? '').length < 2) errors.push('Name is missing');
  if (!centre) errors.push(r.centre ? `Centre code ${r.centre} is not known` : 'Centre code is missing'); else if (ref.onlyCentre && centre !== ref.onlyCentre) errors.push('This is another centre');
  if (!level) errors.push(r.level ? `Level ${r.level} is not in the list` : 'Level is missing');
  if (!shift) errors.push(r.shift ? `Shift ${r.shift} is not known` : 'Shift is missing');
  if (roll && ref.taken.has(roll)) errors.push(`Roll number ${r.roll} is already used`); if (roll && seen.has(roll)) errors.push(`Roll number ${r.roll} is repeated in the file`); if (roll) seen.add(roll);
  const dob = r.dob ? parseDob(r.dob) : null; if (r.dob && !dob) errors.push(`Date of birth ${r.dob} is not valid`);
  return { errors, data: { ...r, centre_id: centre ?? null, level_id: level ?? null, shift_id: shift ?? null, dob } };
}
export function checkMarks(r: Record<string, string>, ref: MarksRef, seen: Set<string>) {
  const errors: string[] = [], roll = (r.roll ?? '').toUpperCase(), g = ref.regs.get(roll), m = /^\d+(\.\d{1,2})?$/.test(r.marks ?? '') ? Number(r.marks) : NaN;
  if (!roll) errors.push('Roll number is missing'); else if (!g) errors.push(`Roll number ${r.roll} is not registered`); if (roll && seen.has(roll)) errors.push(`Roll number ${r.roll} is repeated in the file`); seen.add(roll);
  if (Number.isNaN(m)) errors.push(r.marks ? `Marks "${r.marks}" is not valid` : 'Marks are missing'); else if (g && m > g.max) errors.push(`Marks ${m} are above the maximum ${g.max} for ${g.level}`);
  return { errors, data: { ...r, registration_id: g?.id ?? null, value: Number.isNaN(m) ? null : m } };
}

export async function previewImport(ctx: Ctx, championship: string, kind: Kind, filename: string, file: Uint8Array) { need(ctx, kind === 'students' ? 'students.import' : 'marks.import');
  if (file.length > 8e6) throw new AppError('The file is larger than 8 MB.');
  const sheet = await readSheet(filename, file).catch(() => { throw new AppError('The file cannot be read. Save it as Excel (.xlsx) or CSV and try again.'); });
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, ''), head = (sheet.shift() ?? []).map(norm), cols = COLS[kind], at = cols.map((c) => head.findIndex((h) => c.names.includes(h)));
  const missing = cols.filter((c, i) => c.required && at[i] === -1); if (missing.length) throw new AppError(`Column not found: ${missing.map((c) => c.label).join(', ')}. Download the template to see the layout.`);
  if (!sheet.length) throw new AppError('The file has no rows.'); if (sheet.length > 20000) throw new AppError('Import at most 20,000 rows at a time.');
  const raw = sheet.map((r) => Object.fromEntries(cols.map((c, i) => [c.key, at[i]! >= 0 ? (r[at[i]!] ?? '') : ''])) as Record<string, string>);
  return db(ctx, async (tx) => {
    const seen = new Set<string>(); let rows: { errors: string[]; data: any }[];
    if (kind === 'students') { const rolls = raw.map((r) => r.roll!.toUpperCase()).filter(Boolean);
      const ref: StudentRef = { onlyCentre: isCentre(ctx.role) ? ctx.centreId : null, centres: new Map((await tx.centres.findMany()).map((c) => [c.code.toUpperCase(), c.id])), levels: new Map((await tx.levels.findMany({ where: { championship_id: championship } })).map((l) => [levelKey(l.code), l.id])), shifts: new Map((await tx.shifts.findMany()).map((s) => [s.name.toLowerCase().replace(/\s/g, ''), s.id])), taken: new Set((await tx.$queryRaw<{ r: string }[]>`select taken_rolls(${championship}::uuid, ${rolls}::text[]) as r`).map((x) => x.r)) };
      rows = raw.map((r) => checkStudent(r, ref, seen));
    } else { const ref: MarksRef = { regs: new Map((await tx.$queryRaw<any[]>`select upper(g.roll_no) as roll, g.id, l.max_marks::float as max, l.code as level from registrations g join levels l on l.id = g.level_id where g.championship_id = ${championship}::uuid and g.deleted_at is null`).map((r) => [r.roll, r])) }; rows = raw.map((r) => checkMarks(r, ref, seen)); }
    const b = await tx.import_batches.create({ data: { org_id: ctx.org.id, championship_id: championship, kind, filename: filename.slice(0, 120), total_rows: rows.length, error_rows: rows.filter((r) => r.errors.length).length, created_by: ctx.userId } });
    for (let i = 0; i < rows.length; i += 2000) await tx.import_rows.createMany({ data: rows.slice(i, i + 2000).map((r, k) => ({ org_id: ctx.org.id, batch_id: b.id, row_no: i + k + 2, data: r.data, errors: r.errors })) });
    return b.id;
  }, 90_000);
}
export const getImport = (ctx: Ctx, id: string) => db(ctx, async (tx) => { const b = await tx.import_batches.findUnique({ where: { id } }); if (!b) throw new AppError('Import was not found.', 404); return { ...b, bad: await tx.import_rows.findMany({ where: { batch_id: id, NOT: { errors: { equals: [] } } }, orderBy: { row_no: 'asc' }, take: 300 }), good: await tx.import_rows.findMany({ where: { batch_id: id, errors: { equals: [] } }, orderBy: { row_no: 'asc' }, take: 20 }) }; });
export const listImports = (ctx: Ctx, championship: string) => db(ctx, (tx) => tx.import_batches.findMany({ where: { championship_id: championship }, orderBy: { created_at: 'desc' }, take: 20 }));

export async function commitImport(ctx: Ctx, id: string) {
  return db(ctx, async (tx) => {
    const [b] = await tx.$queryRaw<any[]>`select * from import_batches where id = ${id}::uuid for update`; if (!b) throw new AppError('Import was not found.', 404); need(ctx, b.kind === 'students' ? 'students.import' : 'marks.import'); if (b.status !== 'preview') throw new AppError('This import is already done.');
    const rows = (await tx.import_rows.findMany({ where: { batch_id: id, errors: { equals: [] } }, orderBy: { row_no: 'asc' } })).map((r) => ({ id: r.id, d: r.data as any })); if (!rows.length) throw new AppError('No row can be imported. Correct the file and upload it again.');
    const n = b.kind === 'students' ? await commitStudents(tx, ctx, b, rows) : await commitMarks(tx, ctx, b, rows);
    await tx.import_batches.update({ where: { id }, data: { status: 'committed', committed_at: new Date() } }); await audit(tx, ctx, `import.${b.kind}`, 'import', id, { file: b.filename, rows: n });
    await notify(tx, ctx, { to: ADMINS, kind: 'import', title: b.kind === 'students' ? 'Students imported' : 'Marks imported', body: `${ctx.userName} imported ${n} rows from ${b.filename}.`, href: `/import/${id}` }); return n;
  }, 120_000).catch((e: any) => { if (/registrations_roll_live|P2002|duplicate key/.test(String(e?.message) + e?.code)) throw new AppError('A roll number in this file was used in the meantime. Upload the file again.'); throw e; });
}
async function commitStudents(tx: Tx, ctx: Ctx, b: any, rows: { id: string; d: any }[]) {
  const blank = rows.filter((r) => !r.d.roll), gen = blank.length ? await nextRolls(tx, ctx, b.championship_id, blank.length, new Set(rows.map((r) => r.d.roll.toUpperCase()))) : []; blank.forEach((r, i) => { r.d.roll = gen[i]; });
  const made = rows.map((r) => ({ ...r, sid: crypto.randomUUID(), gid: crypto.randomUUID() })), status = isCentre(ctx.role) ? 'pending' : 'approved';
  for (let i = 0; i < made.length; i += 2000) { const p = made.slice(i, i + 2000);
    await tx.students.createMany({ data: p.map((r) => ({ id: r.sid, org_id: ctx.org.id, home_centre_id: r.d.centre_id, name: r.d.name.slice(0, 100), dob: r.d.dob ? new Date(r.d.dob) : null, guardian_name: r.d.guardian || null, guardian_phone: r.d.phone || null })) });
    await tx.registrations.createMany({ data: p.map((r) => ({ id: r.gid, org_id: ctx.org.id, championship_id: b.championship_id, student_id: r.sid, centre_id: r.d.centre_id, level_id: r.d.level_id, shift_id: r.d.shift_id, roll_no: r.d.roll, status })) });
    await tx.$executeRaw`update import_rows r set undo = x.undo from jsonb_to_recordset(${JSON.stringify(p.map((r) => ({ id: r.id, undo: { registration_id: r.gid } })))}::jsonb) as x(id uuid, undo jsonb) where r.id = x.id`; }
  return made.length;
}
async function commitMarks(tx: Tx, ctx: Ctx, b: any, rows: { id: string; d: any }[]) {
  const old = new Map((await tx.results.findMany({ where: { championship_id: b.championship_id } })).map((r) => [r.registration_id, r]));
  const load = rows.map((r) => { const o = old.get(r.d.registration_id); return { id: r.id, reg: r.d.registration_id, marks: r.d.value, undo: { registration_id: r.d.registration_id, before: o && !o.deleted_at ? { marks: Number(o.marks), original_marks: Number(o.original_marks), adjust_reason: o.adjust_reason, source: o.source, external_ref: o.external_ref, position: o.position, position_source: o.position_source, override_reason: o.override_reason } : null, after: r.d.value } }; }), json = JSON.stringify(load);
  await tx.$executeRaw`insert into results (org_id, championship_id, registration_id, marks, original_marks, source) select ${ctx.org.id}::uuid, ${b.championship_id}::uuid, x.reg, x.marks, x.marks, 'import' from jsonb_to_recordset(${json}::jsonb) as x(reg uuid, marks numeric)
    on conflict (registration_id) do update set marks = excluded.marks, original_marks = excluded.marks, adjust_reason = null, source = 'import', external_ref = null, deleted_at = null, updated_at = now()`;
  await tx.$executeRaw`update import_rows r set undo = x.undo from jsonb_to_recordset(${json}::jsonb) as x(id uuid, undo jsonb) where r.id = x.id`; await recompute(tx, b.championship_id, null); return load.length;
}
/** Puts everything back as it was. Rows someone changed after the import are left alone and counted. */
export async function rollbackImport(ctx: Ctx, id: string) {
  return db(ctx, async (tx) => {
    const [b] = await tx.$queryRaw<any[]>`select * from import_batches where id = ${id}::uuid for update`; if (!b) throw new AppError('Import was not found.', 404); need(ctx, b.kind === 'students' ? 'students.import' : 'marks.import'); if (b.status !== 'committed') throw new AppError('Only a finished import can be undone.');
    const undo = (await tx.import_rows.findMany({ where: { batch_id: id, NOT: { undo: { equals: Prisma.DbNull } } }, select: { undo: true } })).map((r) => r.undo as any); let kept = 0, done = 0;
    if (b.kind === 'students') { const ids = undo.map((u) => u.registration_id), withMarks = new Set((await tx.results.findMany({ where: { registration_id: { in: ids }, deleted_at: null }, select: { registration_id: true } })).map((r) => r.registration_id)), go = ids.filter((x: string) => !withMarks.has(x)); kept = withMarks.size;
      done = (await tx.registrations.updateMany({ where: { id: { in: go }, deleted_at: null }, data: { deleted_at: new Date(), status: 'archived' } })).count;
    } else { const now = new Map((await tx.results.findMany({ where: { registration_id: { in: undo.map((u) => u.registration_id) } } })).map((r) => [r.registration_id, r]));
      for (const u of undo) { const r = now.get(u.registration_id); if (!r || r.source !== 'import' || Number(r.marks) !== u.after || r.adjust_reason || r.published_at) { kept++; continue; } await tx.results.update({ where: { id: r.id }, data: u.before ?? { deleted_at: new Date(), position: null } }); done++; } await recompute(tx, b.championship_id, null); }
    await tx.import_batches.update({ where: { id }, data: { status: 'rolled_back' } }); await audit(tx, ctx, 'import.undone', 'import', id, { done, kept }); return { done, kept };
  }, 180_000);
}
