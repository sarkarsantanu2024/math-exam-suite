import { readSheet, tableCsv, tablesXlsx } from '@nexvora/print';
import { AppError, audit, db, need, Prisma, type Ctx, type Tx } from './db';
import { recompute } from './marks';
import { ADMINS, notify } from './notify';
import { Phone } from './people';
import { isCentre } from './permissions';
import { levelKey, partOf } from './setup';
import { nextRolls } from './students';

export type Kind = 'students' | 'marks';
export type ImportCol = { key: string; label: string; names: string[]; required?: boolean; sample: string };
const COLS: Record<Kind, ImportCol[]> = {
  students: [
    { key: 'roll', label: 'Roll No', names: ['rollno', 'roll', 'rollnumber'], sample: '' }, { key: 'name', label: 'Student Name', names: ['name', 'studentname', 'student'], required: true, sample: 'Riya Sen' }, { key: 'phone', label: 'Student Phone', names: ['studentphone', 'studentphoneno', 'studentphonenumber', 'studentmobile', 'guardianphone', 'guardianphoneno', 'phone', 'phoneno', 'phonenumber', 'mobile', 'mobileno', 'mobilenumber', 'whatsapp', 'whatsappno', 'whatsappnumber', 'contactno', 'contactnumber'], sample: '9800000000' },
    { key: 'centre', label: 'Centre Code', names: ['centrecode', 'centercode', 'centre', 'center', 'code'], required: true, sample: '036' }, { key: 'level', label: 'Level', names: ['level'], required: true, sample: 'L - 4' }, { key: 'shift', label: 'Shift', names: ['shift'], required: true, sample: '1st Shift' }, { key: 'status', label: 'Status', names: ['status'], sample: 'Active' },
    { key: 'dob', label: 'Date of birth', names: ['dateofbirth', 'dob', 'birthdate'], sample: '2016-05-21' }, { key: 'guardian', label: 'Guardian name', names: ['guardianname', 'guardian', 'parent', 'fathername'], sample: 'A. Sen' }],
  marks: [{ key: 'roll', label: 'Roll no', names: ['rollno', 'roll', 'rollnumber'], required: true, sample: 'G-001' }, { key: 'marks', label: 'Marks', names: ['marks', 'obtainedmarks', 'mark', 'score'], required: true, sample: '118' }, { key: 'position', label: 'Position', names: ['position', 'rank', 'place'], sample: '' }],
};
const sheet = (kind: Kind, rows = [Object.fromEntries(COLS[kind].map((c) => [c.key, c.sample]))]) => ({ title: kind === 'students' ? 'Students' : 'Marks', columns: COLS[kind], rows });
export const importTemplate = (kind: Kind) => tablesXlsx([sheet(kind)]);
/** A small example list as CSV. The students use centre codes, levels and shifts this company really has, so the file can be uploaded as it is. */
export const importSample = async (ctx: Ctx, kind: Kind, championship: string | null) => { need(ctx, kind === 'students' ? 'students.import' : 'marks.import'); if (kind === 'marks') return tableCsv(sheet(kind));
  return db(ctx, async (tx) => { const centres = await tx.centres.findMany({ where: { status: 'active', ...(championship && await partOf(tx, championship)) }, orderBy: { code: 'asc' }, take: 3 }), levels = championship ? await tx.levels.findMany({ where: { championship_id: championship }, orderBy: { sort_order: 'asc' }, take: 3 }) : [], shifts = await tx.shifts.findMany({ orderBy: { sort_order: 'asc' }, take: 2 });
    return tableCsv(sheet(kind, [['Riya Sen', '9800000011', '2016-05-21', 'Anita Sen'], ['Arjun Das', '9800000012', '2015-11-03', 'Bimal Das'], ['Tania Khatun', '9800000013', '2017-02-14', 'Rahim Khatun']].map(([name, phone, dob, guardian], i) => ({ roll: '', name: name!, phone: phone!, centre: centres[i % (centres.length || 1)]?.code ?? '001', level: levels[i % (levels.length || 1)]?.code ?? 'L - 1', shift: shifts[i % (shifts.length || 1)]?.name ?? 'Shift 1', status: 'Active', dob: dob!, guardian: guardian! })))); }); };

export type StudentRef = { centres: Map<string, string>; levels: Map<string, string>; shifts: Map<string, string>; taken: Set<string>; onlyCentre: string | null; /** codes of centres that are not part of this championship */ outside?: Map<string, string>; /** Students already in the championship, by roll number and by who they are. */ have?: Map<string, Known>; same?: Map<string, (string | null)[]>; /** the same students with their phone, so that a missing number can be filled in */ people?: Map<string, Person[]> };
type Person = { sid: string; phone: string | null; dob: string | null };
type Known = { name: string; centre_id: string; level_id: string; shift_id: string; at: string; sid?: string; phone?: string | null };
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const who = (d: { name?: string; centre_id: string | null; level_id: string | null; shift_id: string | null }) => [plain(d.name ?? ''), d.centre_id, d.level_id, d.shift_id].join('|');
export type MarksRef = { regs: Map<string, { id: string; max: number; level: string; marks?: number | null; original?: number | null; position?: number | null; published?: boolean }>; };
/** "1st Shift", "Shift 1", "1" and "1st" are the same shift. Named shifts such as "Morning" stay as they are. */
export const shiftKey = (s: string) => { const k = s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), n = /^(\d+)(?:st|nd|rd|th)?(?:shift)?$|^shift(\d+)$/.exec(k); return n ? `shift${Number(n[1] ?? n[2])}` : k; };
/** Excel turns 036 into 36, so a code is also found without its leading zeros, unless that is another centre's code. */
export function codeMap(centres: { code: string; id: string }[]) { const m = new Map(centres.map((c) => [c.code.toUpperCase(), c.id])), bare = new Map<string, string | null>(); for (const c of centres) if (/^0+\d+$/.test(c.code)) { const k = String(Number(c.code)); bare.set(k, bare.has(k) ? null : c.id); } for (const [k, id] of bare) if (id && !m.has(k)) m.set(k, id); return m; }
/** Accepts 2016-05-21, 21/05/2016 and 21-5-2016 (day first, as written in India). */
export function parseDob(s: string): string | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(s), b = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s), [y, m, d] = a ? [a[1], a[2], a[3]] : b ? [b[3], b[2]!.padStart(2, '0'), b[1]!.padStart(2, '0')] : [];
  if (!y) return null; const iso = `${y}-${m}-${d}`, t = new Date(iso + 'T00:00:00Z'); return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === iso && +t < Date.now() && Number(y) > 1920 ? iso : null;
}
/** Pure row checks, unit tested. `seen` catches repeats inside the file. `dup` marks a row that is already in, so the same file can be uploaded again safely. */
export function checkStudent(r: Record<string, string>, ref: StudentRef, seen: Set<string>) {
  const errors: string[] = [], centre = ref.centres.get((r.centre ?? '').toUpperCase()), level = ref.levels.get(levelKey(r.level ?? '')), shift = ref.shifts.get(shiftKey(r.shift ?? '')), roll = (r.roll ?? '').toUpperCase();
  const dob = r.dob ? parseDob(r.dob) : null, data: Record<string, any> = { ...r, centre_id: centre ?? null, level_id: level ?? null, shift_id: shift ?? null, dob }, id = who(data as any), old = roll ? ref.have?.get(roll) : undefined, dup = (m: string) => ({ errors: [m], dup: true, data: { ...data, dup: true } });
  const tel = r.phone ? Phone.safeParse(r.phone) : null; if (tel?.success) data.phone = tel.data;
  // Already there but without a phone: the row only fills in the number.
  const fill = (p?: { sid?: string; phone?: string | null }) => { if (!p?.sid || p.phone || !tel?.success || seen.has(`tel|${p.sid}`)) return null; seen.add(`tel|${p.sid}`); return { errors: [] as string[], dup: false, data: { ...data, fill: p.sid } as Record<string, any> }; };
  const other = (p?: { phone?: string | null }) => (!tel ? '' : !tel.success ? `. ${r.phone} is not a 10 digit mobile number` : p?.phone && p.phone !== tel.data ? `. The phone here is ${p.phone} and was not changed` : '');
  if (old && plain(old.name) === plain(r.name ?? '')) return fill(old) ?? dup((who(old) === id ? 'Already added' : `Already added as ${old.at}. Not changed`) + other(old));
  // Without a roll number a student is the same when name, centre, level and shift match and no date of birth says otherwise.
  if (!roll && ref.same?.get(id)?.some((d) => !d || !dob || d === dob)) { const p = (ref.people?.get(id) ?? []).filter((x) => !x.dob || !dob || x.dob === dob); return (p.length === 1 ? fill(p[0]) : null) ?? dup('Already added' + (p.length === 1 ? other(p[0]) : '')); }
  if ((r.name ?? '').length < 2) errors.push('Name is missing');
  if (!centre) errors.push(r.centre ? (ref.outside?.has((r.centre ?? '').toUpperCase()) ? `Centre ${r.centre} does not take part in this championship` : `Centre code ${r.centre} is not known. Add the centre first`) : 'Centre code is missing'); else if (ref.onlyCentre && centre !== ref.onlyCentre) errors.push('This is another centre');
  if (!level) errors.push(r.level ? `Level ${r.level} is not in the list` : 'Level is missing');
  if (!shift) errors.push(r.shift ? `Shift ${r.shift} is not known` : 'Shift is missing');
  if (r.status && !/^(active|approved|pending|waiting)$/i.test(r.status)) errors.push(`Status is ${r.status}, so the student is left out`);
  if (old) errors.push(`Roll number ${r.roll} already belongs to ${old.name}`); else if (roll && ref.taken.has(roll)) errors.push(`Roll number ${r.roll} is already used`); if (roll && seen.has(`${roll}|${id}`)) return dup('Repeated in the file'); if (roll && seen.has(roll)) errors.push(`Roll number ${r.roll} is repeated in the file`); if (roll) { seen.add(roll); seen.add(`${roll}|${id}`); }
  if (r.dob && !dob) errors.push(`Date of birth ${r.dob} is not valid`); if (tel && !tel.success) errors.push(`Student phone ${r.phone} is not a 10 digit mobile number`);
  if (!roll && !errors.length) { if (seen.has(`|${id}|${dob ?? 'any'}`) || (dob && seen.has(`|${id}|none`))) return dup('Repeated in the file'); seen.add(`|${id}|${dob ?? 'none'}`); seen.add(`|${id}|any`); }
  return { errors, dup: false, data };
}
export function checkMarks(r: Record<string, string>, ref: MarksRef, seen: Set<string>) {
  const errors: string[] = [], roll = (r.roll ?? '').toUpperCase(), g = ref.regs.get(roll), m = /^\d+(\.\d{1,2})?$/.test(r.marks ?? '') ? Number(r.marks) : NaN, p = /^([1-9]\d{0,3})(?:st|nd|rd|th)?$/i.exec(r.position ?? ''), place = p ? Number(p[1]) : null;
  if (g && !seen.has(roll) && !Number.isNaN(m) && g.marks != null && (g.marks === m || g.original === m) && (r.position ? place === g.position : true)) { seen.add(roll); return { errors: ['These marks are already in'], dup: true, data: { ...r, registration_id: g.id, value: m, dup: true } as Record<string, any> }; }
  if (!roll) errors.push('Roll number is missing'); else if (!g) errors.push(`Roll number ${r.roll} is not registered`); if (roll && seen.has(roll)) errors.push(`Roll number ${r.roll} is repeated in the file`); seen.add(roll);
  if (Number.isNaN(m)) errors.push(r.marks ? `Marks "${r.marks}" is not valid` : 'Marks are missing'); else if (g && m > g.max) errors.push(`Marks ${m} are above the maximum ${g.max} for ${g.level}`);
  if (r.position && !place && !/^(-|–|—|unassigned|none)$/i.test(r.position)) errors.push(`Position "${r.position}" is not valid`);
  return { errors, dup: false, data: { ...r, place, registration_id: g?.id ?? null, value: Number.isNaN(m) ? null : m, ...(g?.marks != null && { was: g.marks }), ...(g?.marks != null && g.published && { live: true }) } as Record<string, any> };
}

/** The rows of an uploaded list, by our own column keys. Column order, extra columns and capital letters do not matter. */
export async function readRows(cols: ImportCol[], filename: string, file: Uint8Array) {
  if (file.length > 8e6) throw new AppError('The file is larger than 8 MB.');
  const sheet = await readSheet(filename, file).catch(() => { throw new AppError('This file cannot be read. Open it in Excel, save it as .xlsx or .csv and try again.'); });
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, ''), head = (sheet.shift() ?? []).map(norm), at = cols.map((c) => head.findIndex((h) => c.names.includes(h)));
  const missing = cols.filter((c, i) => c.required && at[i] === -1); if (missing.length) throw new AppError(`Column not found: ${missing.map((c) => c.label).join(', ')}. Download the template to see the layout.`);
  if (!sheet.length) throw new AppError('The file has no rows.'); if (sheet.length > 20000) throw new AppError('Import at most 20,000 rows at a time.');
  return sheet.map((r) => Object.fromEntries(cols.map((c, i) => [c.key, at[i]! >= 0 ? (r[at[i]!] ?? '') : ''])) as Record<string, string>);
}
/** Everyone already in the championship that this person may see, to recognise repeats. */
async function known(tx: Tx, championship: string) {
  const all = await tx.$queryRaw<(Known & Person & { roll: string })[]>`select upper(g.roll_no) as roll, st.id as sid, st.guardian_phone as phone, st.name, to_char(st.dob, 'YYYY-MM-DD') as dob, g.centre_id, g.level_id, g.shift_id, concat_ws(', ', c.code || ' ' || c.name, l.code, s.name) as at from registrations g join students st on st.id = g.student_id join centres c on c.id = g.centre_id join levels l on l.id = g.level_id join shifts s on s.id = g.shift_id where g.championship_id = ${championship}::uuid and g.deleted_at is null`, same = new Map<string, (string | null)[]>(), people = new Map<string, Person[]>();
  for (const k of all) { const w = who(k); same.set(w, [...(same.get(w) ?? []), k.dob]); people.set(w, [...(people.get(w) ?? []), k]); } return { have: new Map(all.map((k) => [k.roll, k as Known])), same, people };
}
export async function previewImport(ctx: Ctx, championship: string, kind: Kind, filename: string, file: Uint8Array) { need(ctx, kind === 'students' ? 'students.import' : 'marks.import');
  const raw = await readRows(COLS[kind], filename, file);
  return db(ctx, async (tx) => {
    const seen = new Set<string>(); let rows: { errors: string[]; data: any }[];
    if (kind === 'students') { const rolls = raw.map((r) => r.roll!.toUpperCase()).filter(Boolean);
      const ref: StudentRef = { ...(await known(tx, championship)), onlyCentre: isCentre(ctx.role) ? ctx.centreId : null, centres: codeMap(await tx.centres.findMany({ where: await partOf(tx, championship) })), outside: codeMap(await tx.centres.findMany()), levels: new Map((await tx.levels.findMany({ where: { championship_id: championship } })).map((l) => [levelKey(l.code), l.id])), shifts: new Map((await tx.shifts.findMany()).map((s) => [shiftKey(s.name), s.id])), taken: new Set((await tx.$queryRaw<{ r: string }[]>`select taken_rolls(${championship}::uuid, ${rolls}::text[]) as r`).map((x) => x.r)) };
      rows = raw.map((r) => checkStudent(r, ref, seen));
    } else { const ref: MarksRef = { regs: new Map((await tx.$queryRaw<any[]>`select upper(g.roll_no) as roll, g.id, l.max_marks::float as max, l.code as level, s.marks::float as marks, s.original_marks::float as original, s.position, s.published_at is not null as published from registrations g join levels l on l.id = g.level_id left join results s on s.registration_id = g.id and s.deleted_at is null where g.championship_id = ${championship}::uuid and g.deleted_at is null`).map((r) => [r.roll, r])) }; rows = raw.map((r) => checkMarks(r, ref, seen)); }
    if (rows.some((r) => r.data.place)) need(ctx, 'position.override');
    const b = await tx.import_batches.create({ data: { org_id: ctx.org.id, championship_id: championship, kind, filename: filename.slice(0, 120), total_rows: rows.length, error_rows: rows.filter((r) => r.errors.length).length, created_by: ctx.userId } });
    for (let i = 0; i < rows.length; i += 2000) await tx.import_rows.createMany({ data: rows.slice(i, i + 2000).map((r, k) => ({ org_id: ctx.org.id, batch_id: b.id, row_no: i + k + 2, data: r.data, errors: r.errors })) });
    return b.id;
  }, 90_000);
}
export const getImport = (ctx: Ctx, id: string) => db(ctx, async (tx) => { const b = await tx.import_batches.findUnique({ where: { id } }); if (!b) throw new AppError('Import was not found.', 404); const [k] = await tx.$queryRaw<{ dups: number; replaces: number; fills: number }[]>`select count(*) filter (where errors = '[]'::jsonb and data ? 'fill')::int as fills, count(*) filter (where data->>'dup' = 'true')::int as dups, count(*) filter (where errors = '[]'::jsonb and data ? 'was')::int as replaces from import_rows where batch_id = ${id}::uuid`, isDup = { data: { path: ['dup'], equals: true } }, bad = { batch_id: id, NOT: { errors: { equals: [] } } };
  return { ...b, ...k!, problems: b.error_rows - k!.dups, dup: await tx.import_rows.findMany({ where: { ...bad, ...isDup }, orderBy: { row_no: 'asc' }, take: 100 }), bad: await tx.$queryRaw<{ id: string; row_no: number; data: any; errors: string[] }[]>`select id, row_no, data, errors from import_rows where batch_id = ${id}::uuid and errors <> '[]'::jsonb and coalesce(data->>'dup', '') <> 'true' order by row_no limit 300`, good: await tx.import_rows.findMany({ where: { batch_id: id, errors: { equals: [] } }, orderBy: { row_no: 'asc' }, take: 20 }) }; });
export const listImports = (ctx: Ctx, championship: string) => db(ctx, (tx) => tx.import_batches.findMany({ where: { championship_id: championship }, orderBy: { created_at: 'desc' }, take: 20 }));

export async function commitImport(ctx: Ctx, id: string) {
  return db(ctx, async (tx) => {
    const [b] = await tx.$queryRaw<any[]>`select * from import_batches where id = ${id}::uuid for update`; if (!b) throw new AppError('Import was not found.', 404); need(ctx, b.kind === 'students' ? 'students.import' : 'marks.import'); if (b.status !== 'preview') throw new AppError('This import is already done.');
    const rows = (await tx.import_rows.findMany({ where: { batch_id: id, errors: { equals: [] } }, orderBy: { row_no: 'asc' } })).map((r) => ({ id: r.id, d: r.data as any })); if (!rows.length) throw new AppError('There is nothing new to save in this file.');
    const n = b.kind === 'students' ? await commitStudents(tx, ctx, b, rows) : await commitMarks(tx, ctx, b, rows);
    await tx.import_batches.update({ where: { id }, data: { status: 'committed', committed_at: new Date() } }); await audit(tx, ctx, `import.${b.kind}`, 'import', id, { file: b.filename, rows: n });
    await notify(tx, ctx, { to: ADMINS, kind: 'import', title: b.kind === 'students' ? 'Students imported' : 'Marks imported', body: `${ctx.userName} imported ${n} rows from ${b.filename}.`, href: `/import/${id}` }); return n;
  }, 120_000).catch((e: any) => { if (/registrations_roll_live|P2002|duplicate key/.test(String(e?.message) + e?.code)) throw new AppError('A roll number in this file was used in the meantime. Upload the file again.'); throw e; });
}
async function commitStudents(tx: Tx, ctx: Ctx, b: any, every: { id: string; d: any }[]) {
  const fills = every.filter((r) => r.d.fill), rows = every.filter((r) => !r.d.fill);
  if (fills.length) await tx.$executeRaw`with x as (select * from jsonb_to_recordset(${JSON.stringify(fills.map((r) => ({ id: r.id, sid: r.d.fill, phone: r.d.phone })))}::jsonb) as x(id uuid, sid uuid, phone text)), done as (update students t set guardian_phone = x.phone, updated_at = now() from x where t.id = x.sid and coalesce(t.guardian_phone, '') = '' returning t.id)
    update import_rows r set undo = jsonb_build_object('student_id', x.sid, 'phone', x.phone) from x join done on done.id = x.sid where r.id = x.id`;
  if (!rows.length) return fills.length;
  // Two people may save the same list at the same moment: wait for the other one, then look again.
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${'roll' + b.championship_id}))`;
  const { same } = await known(tx, b.championship_id); if (rows.some((r) => !r.d.roll && same.get(who(r.d))?.some((d) => !d || !r.d.dob || d === r.d.dob))) throw new AppError('Some of these students were added in the meantime. Upload the file again.');
  const blank = rows.filter((r) => !r.d.roll), gen = blank.length ? await nextRolls(tx, ctx, b.championship_id, blank.length, new Set(rows.map((r) => r.d.roll.toUpperCase()))) : []; blank.forEach((r, i) => { r.d.roll = gen[i]; });
  const made = rows.map((r) => ({ ...r, sid: crypto.randomUUID(), gid: crypto.randomUUID() })), status = isCentre(ctx.role) ? 'pending' : 'approved';
  for (let i = 0; i < made.length; i += 2000) { const p = made.slice(i, i + 2000);
    await tx.students.createMany({ data: p.map((r) => ({ id: r.sid, org_id: ctx.org.id, home_centre_id: r.d.centre_id, name: r.d.name.slice(0, 100), dob: r.d.dob ? new Date(r.d.dob) : null, guardian_name: r.d.guardian || null, guardian_phone: r.d.phone || null })) });
    await tx.registrations.createMany({ data: p.map((r) => ({ id: r.gid, org_id: ctx.org.id, championship_id: b.championship_id, student_id: r.sid, centre_id: r.d.centre_id, level_id: r.d.level_id, shift_id: r.d.shift_id, roll_no: r.d.roll, status })) });
    await tx.$executeRaw`update import_rows r set undo = x.undo from jsonb_to_recordset(${JSON.stringify(p.map((r) => ({ id: r.id, undo: { registration_id: r.gid } })))}::jsonb) as x(id uuid, undo jsonb) where r.id = x.id`; }
  return made.length + fills.length;
}
async function commitMarks(tx: Tx, ctx: Ctx, b: any, rows: { id: string; d: any }[]) {
  const old = new Map((await tx.results.findMany({ where: { championship_id: b.championship_id } })).map((r) => [r.registration_id, r]));
  const load = rows.map((r) => { const o = old.get(r.d.registration_id); return { id: r.id, reg: r.d.registration_id, marks: r.d.value, place: r.d.place ?? null, undo: { registration_id: r.d.registration_id, before: o && !o.deleted_at ? { marks: Number(o.marks), original_marks: Number(o.original_marks), adjust_reason: o.adjust_reason, source: o.source, external_ref: o.external_ref, position: o.position, position_source: o.position_source, override_reason: o.override_reason } : null, after: r.d.value } }; }), json = JSON.stringify(load);
  await tx.$executeRaw`insert into results (org_id, championship_id, registration_id, marks, original_marks, source) select ${ctx.org.id}::uuid, ${b.championship_id}::uuid, x.reg, x.marks, x.marks, 'import' from jsonb_to_recordset(${json}::jsonb) as x(reg uuid, marks numeric)
    on conflict (registration_id) do update set marks = excluded.marks, original_marks = excluded.marks, adjust_reason = null, source = 'import', external_ref = null, deleted_at = null, updated_at = now()`;
  await tx.$executeRaw`update import_rows r set undo = x.undo from jsonb_to_recordset(${json}::jsonb) as x(id uuid, undo jsonb) where r.id = x.id`; await recompute(tx, b.championship_id, null);
  // Positions decided elsewhere come along. Where our own ranking agrees they stay automatic; where it differs they are kept as set by hand.
  await tx.$executeRaw`update results s set position = x.place, position_source = 'manual', override_reason = ${`From the file ${b.filename}`.slice(0, 200)}, updated_at = now() from jsonb_to_recordset(${json}::jsonb) as x(reg uuid, place int) where s.registration_id = x.reg and x.place is not null and (s.position is distinct from x.place or s.position_source = 'manual')`; return load.length;
}
/** Puts everything back as it was. Rows someone changed after the import are left alone and counted. */
export async function rollbackImport(ctx: Ctx, id: string) {
  return db(ctx, async (tx) => {
    const [b] = await tx.$queryRaw<any[]>`select * from import_batches where id = ${id}::uuid for update`; if (!b) throw new AppError('Import was not found.', 404); need(ctx, b.kind === 'students' ? 'students.import' : 'marks.import'); if (b.status !== 'committed') throw new AppError('Only a finished import can be undone.');
    const undo = (await tx.import_rows.findMany({ where: { batch_id: id, NOT: { undo: { equals: Prisma.DbNull } } }, select: { undo: true } })).map((r) => r.undo as any); let kept = 0, done = 0, phones = 0;
    if (b.kind === 'students') { for (const u of undo.filter((u) => u.student_id)) { const n = (await tx.students.updateMany({ where: { id: u.student_id, guardian_phone: u.phone }, data: { guardian_phone: null } })).count; phones += n; if (!n) kept++; } const ids = undo.flatMap((u) => u.registration_id ?? []), withMarks = new Set((await tx.results.findMany({ where: { registration_id: { in: ids }, deleted_at: null }, select: { registration_id: true } })).map((r) => r.registration_id)), go = ids.filter((x: string) => !withMarks.has(x)); kept += withMarks.size;
      done = (await tx.registrations.updateMany({ where: { id: { in: go }, deleted_at: null }, data: { deleted_at: new Date(), status: 'archived' } })).count + phones;
    } else { const now = new Map((await tx.results.findMany({ where: { registration_id: { in: undo.map((u) => u.registration_id) } } })).map((r) => [r.registration_id, r]));
      for (const u of undo) { const r = now.get(u.registration_id); if (!r || r.source !== 'import' || Number(r.marks) !== u.after || r.adjust_reason || r.published_at) { kept++; continue; } await tx.results.update({ where: { id: r.id }, data: u.before ?? { deleted_at: new Date(), position: null, position_source: 'computed', override_reason: null } }); done++; } await recompute(tx, b.championship_id, null); }
    await tx.import_batches.update({ where: { id }, data: { status: 'rolled_back' } }); await audit(tx, ctx, 'import.undone', 'import', id, { done, kept }); return { done, kept };
  }, 180_000);
}
