import { addStudent, contextsFor, createCentreLogins, createExaminers, createLogin, dashboard, db, listChampionships, listLogins, listStudents, lookups, markDemo, pool, saveCentre, setDemo, updateLogin, type Ctx } from '@suite/core';
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { world } from './helpers';
const again = async (c: Ctx) => (await contextsFor({ id: c.userId, name: '' }))[0]!, seen = async (c: Ctx) => ({ cups: (await listChampionships(c)).map((h) => h.name), centres: (await db(c, (tx) => tx.centres.findMany({ orderBy: { code: 'asc' } }))).map((x) => x.code) });

describe('demo data', () => {
  it('is only for the organiser, is made once and comes and goes with the switch', async () => {
    const w = await world('Demo'), others = [await w.member('admin'), await w.member('examiner'), await w.member('viewer'), await w.member('zone_coordinator', { zone_id: w.zone(0) }), await w.member('centre_admin', { centre_id: w.c1 }), await w.member('centre_staff', { centre_id: w.c1 })];
    await addStudent(w.owner, w.h, { name: 'Real Kid', centre_id: w.c1, level_id: w.level('BASIC'), shift_id: w.s1 });
    for (const c of others) await expect(setDemo(c, true)).rejects.toThrow('Only the organiser');
    const id = (await setDemo(w.owner, true))!, on = await again(w.owner); expect(await seen(on)).toEqual({ cups: ['Cup', 'Demo Championship'], centres: ['036', '040', 'DEMO'] }); expect((await listStudents(on, { championship: id })).total).toBe(20); expect((await listStudents(on, { championship: w.h })).total).toBe(1);
    for (const c of others) { const now = await again(c), s = await seen(now); expect(now.demo).toBeUndefined(); expect(s.cups).toEqual(['Cup']); expect(s.centres).not.toContain('DEMO'); expect((await db(now, (tx) => tx.registrations.findMany({ where: { championship_id: id } }))).length).toBe(0); expect((await listStudents(now, { championship: id })).total).toBe(0); expect(await db(now, (tx) => tx.results.count({ where: { championship_id: id } }))).toBe(0); }
    expect((await createCentreLogins(on, { prefix: `q${randomInt(1e4, 1e6)}` })).slips.map((s) => s.centre)).toEqual(['036', '040']);
    await setDemo(on, false); const off = await again(w.owner); expect(await seen(off)).toEqual({ cups: ['Cup'], centres: ['036', '040'] }); expect((await lookups(off, null)).centres).toHaveLength(2); expect(await setDemo(off, true)).toBe(id); expect((await listStudents(await again(w.owner), { championship: id })).total).toBe(20);
    const r = await db({ ...w.owner, demo: 'on' }, (tx) => tx.results.findMany({ where: { championship_id: id }, orderBy: { marks: 'desc' } })); expect(r).toHaveLength(10); expect(r[0]).toMatchObject({ position: 1 });
  });
  it('never mixes with a real championship, or with another company', async () => { const w = await world('Apart'), id = await setDemo(w.owner, true), on = await again(w.owner), demo = await db(on, (tx) => tx.centres.findFirstOrThrow({ where: { demo: true } })); await expect(addStudent(on, w.h, { name: 'Mixed', centre_id: demo.id, level_id: w.level('BASIC'), shift_id: w.s1 })).rejects.toThrow(); const o = await world('Apart2'); expect((await listChampionships({ ...o.owner, demo: 'on' })).map((h) => h.id)).not.toContain(id); });
  it('has a practice examiner who sees nothing else and stops with the switch', async () => {
    const w = await world('Practice'), name = `p${randomInt(1e6, 1e8)}`, f = { name: 'Practice', username: name, pin: '4321', role: 'examiner', demo: 'on' }; await addStudent(w.owner, w.h, { name: 'Real Kid', centre_id: w.c1, level_id: w.level('BASIC'), shift_id: w.s1 }); await expect(createLogin(w.owner, f)).rejects.toThrow('while demo data is on');
    const id = (await setDemo(w.owner, true))!, on = await again(w.owner); await expect(createLogin(on, { ...f, role: 'admin' })).rejects.toThrow('for an examiner'); await createLogin(on, f); const { rows: [u] } = await pool.query('select id, name from "user" where username=$1', [name]), p = (await contextsFor(u))[0]!;
    expect(p.demo).toBe('only'); expect(await seen(p)).toEqual({ cups: ['Demo Championship'], centres: ['DEMO'] }); expect((await listStudents(p, { championship: w.h })).total).toBe(0); expect((await listStudents(p, { championship: id })).total).toBe(20); expect(await db(p, (tx) => tx.students.count())).toBe(20);
    const l = (await listLogins(on)).find((x) => x.username === name)!; expect(l.demo).toBe(true); await expect(updateLogin(on, l.id, { role: 'viewer' })).rejects.toThrow('keeps its role');
    await setDemo(on, false); expect(await contextsFor(u)).toEqual([]); expect((await listLogins(await again(w.owner))).map((x) => x.username)).not.toContain(name);
  });
  it('hides a whole made-up company with its centres, examiners and logins, and brings it back', async () => {
    const w = await world(`Whole${randomInt(1e4, 1e6)}`); await addStudent(w.owner, w.h, { name: 'Made Up', centre_id: w.c1, level_id: w.level('BASIC'), shift_id: w.s1 }); const centre = await w.member('centre_admin', { centre_id: w.c1 }), ex = await w.member('examiner'); await markDemo(w.owner, w.h);
    const on = await again(w.owner); expect(on.demo).toBe('on'); expect((await seen(on)).centres).toEqual(['036', '040']); for (const c of [centre, ex]) { const now = await again(c); expect(now.demo).toBe('only'); expect((await listStudents(now, { championship: w.h })).total).toBe(1); }
    const add = { code: '077', name: 'Later', kind: 'centre', zone_id: w.zone(0), shift_id: '', contact_person: '', phone: '', email: '', address: '', status: 'active' }; await saveCentre(on, null, add); expect((await createExaminers(on, { count: 2 })).made).toHaveLength(2); expect((await createCentreLogins(on)).slips).toHaveLength(3); expect((await listLogins(on)).filter((l) => l.demo)).toHaveLength(6); expect((await dashboard(on, w.h)).people).toMatchObject({ centres: 3, examiners: 3 });
    await setDemo(on, false); const off = await again(w.owner); expect(await seen(off)).toEqual({ cups: [], centres: [] }); expect((await listLogins(off)).map((l) => l.role)).toEqual(['owner']); for (const c of [centre, ex]) expect(await contextsFor({ id: c.userId, name: '' })).toEqual([]);
    await saveCentre(off, null, { ...add, code: '088', name: 'Real' }); expect((await seen(await again(w.owner))).centres).toEqual(['088']); // real work can start while demo data is hidden
    await setDemo(off, true); expect((await seen(await again(w.owner))).centres).toEqual(['036', '040', '077', '088']); });
});
