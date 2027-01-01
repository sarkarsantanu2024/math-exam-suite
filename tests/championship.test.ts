import { addStudent, addTeacher, bringStudents, changeMany, removePhoto, savePhotos, studentPhoto, pool, commitImport, createChampionship, db, enterMarks, examDay, getImport, gradeSets, hallFor, importCentres, importPupils, listChampionships, listPupils, listStudents, listTeachers, lookups, myPlace, myRank, newTeacherPin, oneCentre, previewImport, publish, removeHall, removePupil, removeTeacher, report, rollbackImport, saveGrades, saveHall, saveMyContact, savePupil, saveShiftDay, setLevelMax, setRankBy, setRankingRule, signIn, updateChampionship } from '@suite/core';
import { randomInt, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { world } from './helpers';
type W = Awaited<ReturnType<typeof world>>;
const csv = (s: string) => new TextEncoder().encode(s), board = async (w: W, h = w.h) => Object.fromEntries((await listStudents(w.owner, { championship: h }, 1, 500)).rows.map((r) => [r.roll_no, r]));
const kid = (w: W, roll: string, level: string, o: object = {}) => addStudent(w.owner, w.h, { name: `Kid ${roll}`, roll_no: roll, centre_id: w.c1, level_id: w.level(level), shift_id: w.s1, ...o });
const table = [[1, 128, 130], [2, 123, 127], [3, 118, 122]].map(([position, min, max]) => ({ position, min, max }));

describe('positions by highest marks, or by the table', () => {
  let w: W; beforeAll(async () => { w = await world('RankBy'); await setLevelMax(w.owner, w.level('K - 1'), 130); await setLevelMax(w.owner, w.level('L - 4'), 130); });
  it('ranks inside each shift where the organiser says so, and keeps the table for the rest', async () => {
    await saveGrades(w.owner, { championship: w.h, levels: [w.level('K - 1'), w.level('L - 4')], shift: null, bands: table }); await setRankingRule(w.owner, w.h, { type: 'dense', scope: 'shift' });
    for (const [r, l, m, s] of [['A1', 'K - 1', 70, w.s1], ['A2', 'K - 1', 65, w.s1], ['A3', 'K - 1', 65, w.s1], ['A4', 'K - 1', 60, w.s1], ['A5', 'K - 1', 40, w.s2], ['B1', 'L - 4', 119, w.s1]] as const) await enterMarks(w.owner, { registration_id: (await kid(w, r, l, { shift_id: s })).id, marks: m });
    const pos = async () => { const b = await board(w); return ['A1', 'A2', 'A3', 'A4', 'A5', 'B1'].map((r) => b[r]!.position); }; expect(await pos()).toEqual([null, null, null, null, null, 3]);
    await setRankBy(w.owner, w.h, [w.level('K - 1')], 'marks'); expect(await pos()).toEqual([1, 2, 2, 3, 1, 3]); expect((await gradeSets(w.owner, w.h)).map((s) => s.rank_by).sort()).toEqual(['marks', 'table']);
    await expect((async () => setRankBy(await w.member('examiner'), w.h, [w.level('K - 1')], 'table'))()).rejects.toThrow('permission');
  });
  it('fits the table when the full marks change, but never below marks that are in', async () => {
    await expect(setLevelMax(w.owner, w.level('K - 1'), 60)).rejects.toThrow('already has 70'); expect(await setLevelMax(w.owner, w.level('K - 1'), 80)).toEqual({ fitted: true });
    const s = (await gradeSets(w.owner, w.h)).find((x) => x.levels.some((l) => l.code === 'K - 1'))!; expect(s.bands.map((b) => [b.position, b.min, b.max])).toEqual([[1, 79, 80], [2, 76, 78], [3, 73, 75]]); expect((await board(w)).A2!.position).toBe(2);
  });
  it('changes level, shift and position of many at once, or nothing at all', async () => {
    const b = await board(w), ids = (r: string) => b[r]!.id; await expect(changeMany(w.owner, w.h, { rows: [{ id: ids('A4'), position: 1 }] })).rejects.toThrow('reason');
    await expect(changeMany(w.owner, w.h, { rows: [{ id: ids('A4'), shift_id: w.s2 }, { id: ids('B1'), level_id: w.level('K - 1') }] })).rejects.toThrow('Nothing was saved'); expect((await board(w)).A4!.shift_id).toBe(w.s1);
    expect(await changeMany(w.owner, w.h, { reason: 'Moved by the office', rows: [{ id: ids('A4'), shift_id: w.s2 }, { id: ids('A3'), position: 9 }] })).toBe(2); let n = await board(w); expect([n.A4!.position, n.A5!.position, n.A3!.position, n.A3!.position_source]).toEqual([1, 2, 9, 'manual']);
    await changeMany(w.owner, w.h, { rows: [{ id: ids('A3'), position: null }] }); n = await board(w); expect(n.A3).toMatchObject({ position: 2, position_source: 'computed' }); await expect((async () => changeMany(await w.member('examiner'), w.h, { rows: [{ id: ids('A3'), shift_id: w.s2 }] }))()).rejects.toThrow('permission');
  });
  it('takes positions from a file, marks only the different ones as set by hand, and undoes it', async () => {
    const before = await board(w), id = await previewImport(w.owner, w.h, 'marks', 'old.csv', csv('Roll,Marks,Position\nA1,70,1\nA2,66,5\nA3,65,3rd\nA4,60,x\nA5,99,1\n')), b = await getImport(w.owner, id); expect([b.total_rows, b.dups, b.problems]).toEqual([5, 1, 2]); expect(await commitImport(w.owner, id)).toBe(2);
    let n = await board(w); expect(['A1', 'A2', 'A3'].map((r) => [n[r]!.marks, n[r]!.position, n[r]!.position_source])).toEqual([[70, 1, 'computed'], [66, 5, 'manual'], [65, 3, 'computed']]);
    await expect((async () => previewImport(await w.member('examiner'), w.h, 'marks', 'p.csv', csv('Roll,Marks,Position\nA2,60,1\n')))()).rejects.toThrow('permission');
    expect(await rollbackImport(w.owner, id)).toEqual({ done: 2, kept: 0 }); n = await board(w); for (const r of ['A2', 'A3']) expect(n[r]).toMatchObject({ marks: before[r]!.marks, position: before[r]!.position, position_source: 'computed' });
  });
});

describe('who takes part, and the rank of a centre', () => {
  let w: W, zone: string; beforeAll(async () => { w = await world('Cover'); zone = (await createChampionship(w.owner, { name: 'Zone Cup', year: 2026, stage: 'zone', subject: 'abacus', zone_ids: [w.zone(0)], levels: (await lookups(w.owner, w.h)).levels.slice(0, 3).map((l) => l.master_level_id) })).id; });
  it('opens a championship only to the centres it is for', async () => {
    const a = await w.member('centre_admin', { centre_id: w.c1 }), b = await w.member('centre_admin', { centre_id: w.c2 }), names = async (c: typeof a) => (await listChampionships(c)).map((h) => h.name).sort(), look = await lookups(w.owner, zone);
    expect(await names(a)).toEqual(['Cup', 'Zone Cup']); expect(await names(b)).toEqual(['Cup']); expect(await names(await w.member('zone_coordinator', { zone_id: w.zone(1) }))).toEqual(['Cup']); expect(look.centres.map((c) => c.code)).toEqual(['036']); expect(look.levels).toHaveLength(3);
    const child = { name: 'Out Sider', centre_id: w.c2, level_id: look.levels[0]!.id, shift_id: w.s1 }; await expect(addStudent(w.owner, zone, child)).rejects.toThrow(); await addStudent(w.owner, zone, { ...child, centre_id: w.c1 });
    const id = await previewImport(w.owner, zone, 'students', 's.csv', csv('Name,Centre code,Level,Shift\nNew One,040,K-1,1\n')); expect((await getImport(w.owner, id)).bad[0]!.errors[0]).toContain('does not take part');
    const h = (await listChampionships(w.owner)).find((x) => x.id === zone)!, form = { name: h.name, year: h.year, status: 'active', stage: 'zone', subject: 'abacus' }; await expect(updateChampionship(w.owner, zone, { ...form, zone_ids: [w.zone(1)], centre_ids: [] })).rejects.toThrow('you left out'); await updateChampionship(w.owner, zone, { ...form, zone_ids: [w.zone(0)], centre_ids: [w.c2] }); expect(await names(b)).toEqual(['Cup', 'Zone Cup']);
  });
  it('shows a centre its own rank only, from published results only', async () => {
    const a = await w.member('centre_admin', { centre_id: w.c1 }), b = await w.member('centre_admin', { centre_id: w.c2 }); await setRankingRule(w.owner, w.h, { type: 'dense', scope: 'championship' }); let i = 0; for (const [c, m] of [[w.c1, 90], [w.c2, 95], [w.c2, 80], [w.c1, 85]] as const) await enterMarks(w.owner, { registration_id: (await kid(w, `R${++i}`, 'L - 1', { centre_id: c })).id, marks: m });
    expect(await myRank(a, w.h)).toBeNull(); expect((await report(w.owner, 'ranking', { championship: w.h })).rows.map((r) => [r.rank, r.code, r.p1, r.p2, r.p3])).toEqual([[1, '040', 1, 0, 0], [2, '036', 0, 1, 1]]);
    await publish(w.owner, { championship: w.h, level: null, shift: null }, true); expect(await myRank(a, w.h)).toMatchObject({ rank: 2, centres: 2, zone_rank: 1, zone_centres: 1, final: true }); expect(await myRank(b, w.h)).toMatchObject({ rank: 1 }); const mine = await report(a, 'ranking', { championship: w.h }); expect(mine.rows.map((r) => r.code)).toEqual(['036']); expect((await report(a, 'matrix', { championship: w.h })).rows.map((r) => r.code)).toEqual(['036']);
    const p = await report(w.owner, 'progress', { championship: w.h }); expect(p.rows.at(-1)).toMatchObject({ name: 'Total', students: 4, marked: 4, remaining: 0, done: '100%' });
  });
  it('brings the winners to the next round once, one record per child', async () => {
    const next = (await createChampionship(w.owner, { name: 'Final', year: 2026, copyFrom: w.h, stage: 'national' })).id, d = { from: w.h, to: next, top: 2 }; expect(await bringStudents(w.owner, d, false)).toMatchObject({ ready: 2, already: 0, outside: 0, noLevel: 0, done: false }); expect(await bringStudents(w.owner, d, true)).toMatchObject({ ready: 2, done: true }); expect(await bringStudents(w.owner, d, false)).toMatchObject({ ready: 0, already: 2 }); await expect(bringStudents(w.owner, d, true)).rejects.toThrow('nobody new');
    const old = await board(w), now = await board(w, next); expect(Object.keys(now).sort()).toEqual(['R1', 'R2']); expect(now.R1!.student_id).toBe(old.R1!.student_id); expect(now.R1!.marks).toBeNull(); expect(await bringStudents(w.owner, { from: w.h, to: next }, true)).toMatchObject({ ready: 2 }); expect(await bringStudents(w.owner, { from: w.h, to: zone }, false)).toMatchObject({ ready: 0, noLevel: 4 }); await expect((async () => bringStudents(await w.member('centre_admin', { centre_id: w.c1 }), d, false))()).rejects.toThrow('permission');
  });
});

describe('exam day', () => {
  let w: W; beforeAll(async () => { w = await world('Day'); });
  it('keeps day, times and halls for each championship and says them in words', async () => {
    await saveShiftDay(w.owner, w.h, w.s1, { name: 'Shift 1', held_on: '2027-01-10', report_at: '09:30', starts_at: '10:00', ends_at: '11:15' }); const d = await examDay(w.owner, w.h); expect(d.shifts.map((s) => s.text)).toEqual(['Sun 10 Jan, 10 am to 11:15 am, report by 9:30 am', d.shifts[1]!.text]);
    for (const bad of [{ ends_at: '09:00' }, { report_at: '10:30' }, { starts_at: '25:00' }, { name: '' }]) await expect((async () => saveShiftDay(w.owner, w.h, w.s1, { name: 'Shift 1', starts_at: '10:00', ...bad }))(), JSON.stringify(bad)).rejects.toThrow(); await expect(saveShiftDay(w.owner, w.h, w.s2, { name: 'Shift 1' })).rejects.toThrow('already exists');
    await saveShiftDay(w.owner, w.h, null, { name: 'Evening', starts_at: '17:00' }); expect((await lookups(w.owner, w.h)).shifts.map((s) => s.name)).toContain('Evening');
    await saveHall(w.owner, w.h, null, { name: 'Main hall' }); await saveHall(w.owner, w.h, null, { name: 'Room 2', place: 'First floor', shift_id: w.s1, level_ids: [w.level('L - 1')] }); await saveHall(w.owner, w.h, null, { name: 'Room 3', level_ids: [w.level('L - 1')] }); const { halls } = await examDay(w.owner, w.h), at = (l: string, s: string) => hallFor(halls, w.level(l), s)?.name; expect([at('L - 1', w.s1), at('L - 1', w.s2), at('L - 2', w.s1)]).toEqual(['Room 2', 'Room 3', 'Main hall']);
    const n = await createChampionship(w.owner, { name: 'Next year', year: 2027, copyFrom: w.h }), nl = await lookups(w.owner, n.id), copy = (await examDay(w.owner, n.id)).halls; expect(copy).toHaveLength(3); expect(copy[1]!.level_ids).toEqual([nl.levels.find((l) => l.code === 'L - 1')!.id]); expect((await examDay(w.owner, n.id)).shifts[0]!.text).toBeNull(); await expect(saveHall(w.owner, n.id, null, { name: 'Wrong', level_ids: [w.level('L - 1')] })).rejects.toThrow('not found'); await removeHall(w.owner, halls[2]!.id); expect((await examDay(w.owner, w.h)).halls).toHaveLength(2);
  });
  it('a centre that takes part reads it, others and other companies do not, nobody else changes it', async () => {
    const zone = (await createChampionship(w.owner, { name: 'Small', year: 2026, zone_ids: [w.zone(0)] })).id; await saveHall(w.owner, zone, null, { name: 'Zone hall' }); await saveShiftDay(w.owner, zone, w.s1, { name: 'Shift 1', starts_at: '08:00' }); const a = await w.member('centre_admin', { centre_id: w.c1 }), b = await w.member('centre_admin', { centre_id: w.c2 }), o = (await world('Far')).owner;
    expect((await examDay(a, zone)).halls).toHaveLength(1); for (const c of [b, o]) { const d = await examDay(c, zone); expect(d.halls).toEqual([]); expect(d.shifts.every((s) => !s.starts_at)).toBe(true); }
    for (const c of [a, await w.member('examiner')]) { expect(() => saveHall(c, zone, null, { name: 'Sly' })).toThrow('permission'); expect(() => saveShiftDay(c, zone, w.s1, { name: 'Sly' })).toThrow('permission'); await expect(db(c, (tx) => tx.halls.create({ data: { org_id: w.owner.org.id, championship_id: zone, name: 'x' } }))).rejects.toThrow(); expect((await db(c, (tx) => tx.championship_shifts.updateMany({ data: { starts_at: '01:00' } }))).count).toBe(0); }
  });
  it('a centre gives its own contact; an uploaded list fills only what is empty', async () => {
    const a = await w.member('centre_admin', { centre_id: w.c1 }), staff = await w.member('centre_staff', { centre_id: w.c1 }); await saveMyContact(a, { contact_person: 'Asha Roy', phone: '+91 98300 12345' }); expect((await myPlace(a)).centre).toMatchObject({ contact_person: 'Asha Roy', phone: '9830012345', name: 'Alpha' }); expect(() => saveMyContact(a, { contact_person: 'Asha', phone: '12' })).toThrow(); expect(() => saveMyContact(staff, { contact_person: 'Sly', phone: '9830012345' })).toThrow('Only the login'); await expect(db(staff, (tx) => tx.$executeRaw`select save_my_contact('x', 'y')`)).rejects.toThrow('not allowed');
    const zones = (await lookups(w.owner, w.h)).zones, f = csv(`Centre Code,Centre Name,Zone,Contact person,Phone\n036,Alpha,${zones[0]!.name},Someone Else,9000000009\n040,Beta,${zones[1]!.name},Beta Owner,9000000008\n`); expect(await importCentres(w.owner, 'c.csv', f, { save: true })).toMatchObject({ add: 0, reach: 1 }); const cs = await db(w.owner, (tx) => tx.centres.findMany({ orderBy: { code: 'asc' } })); expect(cs.map((c) => [c.contact_person, c.phone])).toEqual([['Asha Roy', '9830012345'], ['Beta Owner', '9000000008']]);
  });
});

describe("a centre's own class", () => {
  let w: W; beforeAll(async () => { w = await world('Class'); });
  it('teachers keep the register of their own centre; registered students stay with the head office', async () => {
    const a = await w.member('centre_staff', { centre_id: w.c1 }), b = await w.member('centre_admin', { centre_id: w.c2 }); expect(await oneCentre(w.owner)).toBe(false); await savePupil(a, null, { name: 'Small One', class_code: '7', class_level: 'L - 1' }); await kid(w, 'G9', 'L - 1'); let mine = await listPupils(a, {}); expect(mine.rows.map((r) => [r.name, r.code, r.fixed])).toEqual([['Kid G9', 'G9', true], ['Small One', '7', false]]); expect((await listPupils(b, {})).total).toBe(0); expect((await listPupils(a, { level: 'l1' })).total).toBe(2); expect((await listPupils(a, { q: 'small' })).total).toBe(1);
    const [reg, own] = mine.rows; await expect(savePupil(a, reg!.id, { name: 'Hack' })).rejects.toThrow('head office'); await expect(savePupil(b, own!.id, { name: 'Hack' })).rejects.toThrow('not found'); await savePupil(a, own!.id, { name: 'Small Two', class_level: 'L - 2' }); await removePupil(a, own!.id); expect((await listPupils(a, {})).total).toBe(1); expect((await db(b, (tx) => tx.students.updateMany({ where: { id: reg!.id }, data: { name: 'x' } }))).count).toBe(0); await expect(savePupil(w.owner, null, { name: 'No Centre' })).rejects.toThrow('Choose the centre');
  });
  it('uploads a list as often as you like without repeats', async () => { const a = await w.member('centre_admin', { centre_id: w.c1 }), f = csv('Name,Roll no,Level\nRiya Sen,1,L-2\nRiya Sen,2,L-2\nAbir Das,,L-3\n,4,L-1\n'); expect(await importPupils(a, 'c.csv', f)).toMatchObject({ added: 3, already: 0, bad: [{ row: 5 }] }); expect(await importPupils(a, 'c.csv', f)).toMatchObject({ added: 0, already: 3 }); expect((await listPupils(a, { level: 'L - 2' })).total).toBe(2); });
  it('a centre makes logins for its own teachers only', async () => {
    const a = await w.member('centre_admin', { centre_id: w.c1 }), b = await w.member('centre_admin', { centre_id: w.c2 }), staff = await w.member('centre_staff', { centre_id: w.c1 }), u = `t${randomInt(1e7, 1e9)}`; await addTeacher(a, { name: 'New Teacher', username: u, pin: '5719' }); await signIn(u, '5719', randomUUID(), new Headers()); const t = (await listTeachers(a)).find((x) => x.username === u)!; expect((await listTeachers(b)).map((x) => x.username)).not.toContain(u);
    await expect(newTeacherPin(b, t.id)).rejects.toThrow('not found'); await expect((async () => addTeacher(staff, { name: 'Nope', username: `${u}x`, pin: '5719' }))()).rejects.toThrow('permission'); const own = (await db(w.owner, (tx) => tx.memberships.findFirst({ where: { user_id: a.userId } })))!; await expect(removeTeacher(a, own.id)).rejects.toThrow('not found'); const { pin } = await newTeacherPin(a, t.id); await signIn(u, pin, randomUUID(), new Headers()); await removeTeacher(a, t.id); await expect(removeTeacher(a, t.id)).rejects.toThrow('not found');
  });
});

describe('student phone and photo', () => {
  let w: W; beforeAll(async () => { w = await world('Phones'); });
  const up = async (s: string) => { const id = await previewImport(w.owner, w.h, 'students', 's.csv', csv(s)); return { id, b: await getImport(w.owner, id) }; }, phones = async () => Object.fromEntries(Object.entries(await board(w)).map(([k, r]) => [k, r.guardian_phone]));
  it('reads the phone from the list, fills only empty ones, and can be undone', async () => {
    await kid(w, 'P-1', 'L - 4'); await kid(w, 'P-2', 'L - 4', { guardian_phone: '9811111111' }); await kid(w, 'P-3', 'L - 4');
    const f = 'Roll No,Student Name,Student Phone No.,Centre Code,Level,Shift\nP-1,Kid P-1,+91 98000 00001,036,L-4,1\nP-2,Kid P-2,9800000002,036,L-4,1\nP-3,Kid P-3,123,036,L-4,1\nP-4,Kid P-4,09800000004,036,L-4,1\nP-5,Kid P-5,55,036,L-4,1\n,Kid P-1,9800000009,036,L-4,1\n', { id, b } = await up(f);
    expect([b.total_rows, b.dups, b.problems, b.fills]).toEqual([6, 3, 1, 1]); expect(b.bad[0]!.errors.join()).toContain('55 is not a 10 digit'); expect(b.dup.map((r) => (r.errors as string[])[0])).toEqual(['Already added. The phone here is 9811111111 and was not changed', 'Already added. 123 is not a 10 digit mobile number', 'Already added']);
    expect(await commitImport(w.owner, id)).toBe(2); expect(await phones()).toEqual({ 'P-1': '9800000001', 'P-2': '9811111111', 'P-3': null, 'P-4': '9800000004' }); expect((await up(f)).b).toMatchObject({ fills: 0, dups: 5, problems: 1 });
    expect(await rollbackImport(w.owner, id)).toEqual({ done: 2, kept: 0 }); expect(await phones()).toEqual({ 'P-1': null, 'P-2': '9811111111', 'P-3': null });
  });
  it('saves a file that only brings phones, and keeps a number changed later when undone', async () => {
    const { id } = await up('Name,Mobile,Centre,Level,Shift\nKid P-3,9800000033,036,L-4,1\n'); expect(await commitImport(w.owner, id)).toBe(1); const b = await board(w); expect(b['P-3']!.guardian_phone).toBe('9800000033');
    await changeMany(w.owner, w.h, { rows: [{ id: b['P-3']!.id, phone: '98000 00034' }, { id: b['P-2']!.id, phone: '' }] }); expect(await phones()).toMatchObject({ 'P-3': '9800000034', 'P-2': null }); expect(await rollbackImport(w.owner, id)).toEqual({ done: 0, kept: 1 }); expect((await phones())['P-3']).toBe('9800000034');
    await expect(changeMany(w.owner, w.h, { rows: [{ id: b['P-2']!.id, phone: '9800000022' }, { id: b['P-3']!.id, phone: '12' }] })).rejects.toThrow('Nothing was saved'); expect((await phones())['P-2']).toBeNull();
  });
  it('keeps photos inside the organisation and inside the centre', async () => {
    const jpg = (n = 0, wide = 300) => { const b = new Uint8Array(200); b.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 144, wide >> 8, wide & 255, 1, 1, 0x11, 0, n]); b.set([0xff, 0xd9], 198); return b; }, o = await world('Other'), one = (await board(w))['P-1']!.student_id;
    expect(await savePhotos(w.owner, w.h, [{ roll: 'p1', data: jpg() }, { roll: 'P-9', data: jpg() }])).toEqual({ saved: 1, unknown: ['P-9'] }); const v = (await board(w))['P-1']!.photo; expect(v).toHaveLength(12); await savePhotos(w.owner, w.h, [{ roll: 'P-1', data: jpg(1) }]); expect((await board(w))['P-1']!.photo).not.toBe(v); expect(new Uint8Array((await studentPhoto(w.owner, one))!)).toEqual(jpg(1));
    for (const bad of [new Uint8Array(200), jpg(0, 5000), new Uint8Array(160_000)]) await expect(savePhotos(w.owner, w.h, [{ roll: 'P-1', data: bad }])).rejects.toThrow('could not be used');
    const mine = await w.member('centre_admin', { centre_id: w.c1 }), far = await w.member('centre_admin', { centre_id: w.c2 }); expect(await studentPhoto(mine, one)).not.toBeNull(); expect(await studentPhoto(far, one)).toBeNull(); expect(await studentPhoto(o.owner, one)).toBeNull(); expect((await pool.query('select * from student_photos')).rowCount).toBe(0);
    await expect((async () => savePhotos(mine, w.h, [{ roll: 'P-1', data: jpg() }]))()).rejects.toThrow('permission'); await expect((async () => removePhoto(mine, one))()).rejects.toThrow('permission'); expect((await db(mine, (tx) => tx.student_photos.deleteMany())).count).toBe(0);
    await removePhoto(w.owner, one); expect(await studentPhoto(w.owner, one)).toBeNull(); expect((await board(w))['P-1']!.photo).toBeNull();
  });
});
