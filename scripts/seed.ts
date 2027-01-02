// Data for the browser tests, in their own database. All names are made up. For a demo to show people use: pnpm demo.   pnpm e2e:db
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';
config({ quiet: true }); process.env.TZ = 'UTC';
const core = await import('@suite/core'), { createMathScan, diskStorage, httpOcr } = await import('@nexvora/mathscan'), { portalHost } = await import('../packages/mathscan-portal/src/index'), { fill, startOcr } = await import('../tests/ocr');
const { pool } = core, PHONE = '9000000001', PIN = '4826', say = (s: string) => console.log(s);
if ((await pool.query('select 1 from "user" where phone = $1', [PHONE])).rowCount) { say('Demo data is already there.'); process.exit(0); }
let r = 7; const rnd = () => ((r = (r * 48271) % 2147483647) / 2147483647), pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
const FIRST = 'Aarav,Ananya,Arjun,Diya,Ishaan,Kavya,Rohan,Sneha,Aditya,Riya,Soham,Tiyasa,Debanjan,Ankita,Sourav,Moumita,Aritra,Shreya,Rudra,Trisha,Ayan,Pritha,Souvik,Ritika,Arnab,Ishita,Subham,Madhurima,Vihaan,Anwesha'.split(','), LAST = 'Das,Ghosh,Banerjee,Mondal,Sen,Roy,Paul,Chatterjee,Saha,Dutta,Biswas,Mukherjee,Khan,Kumar,Singh,Nandi,Pal,Sarkar,Bose,Hazra'.split(',');
await core.signUp({ name: 'Demo Organiser', company: 'Sunrise Abacus Academy', phone: PHONE, pin: PIN, confirm: PIN, area: 'Salt Lake', state: 'West Bengal', city: 'Kolkata' }, 'seed');
const { rows: [u] } = await pool.query('select id, name from "user" where phone = $1', [PHONE]), me = (await core.contextsFor(u))[0]!;
const ch = await core.createChampionship(me, { name: 'State Abacus and Vedic Maths Championship', year: 2026, event_date: '2026-12-20', venue: 'Town Hall, Kolkata' });
let look = await core.lookups(me, ch.id); const lv = (c: string) => look.levels.find((l) => l.code === c)!, zone = (n: string) => look.zones.find((z) => z.name === n)!.id;
for (const [i, t] of [['10:00', '11:00', '09:30'], ['12:00', '13:00', '11:30']].entries()) await core.saveShiftDay(me, ch.id, look.shifts[i]!.id, { name: `Shift ${i + 1}`, held_on: '2026-12-20', starts_at: t[0], ends_at: t[1], report_at: t[2] });
for (const c of ['L - 4', 'L - 5', 'L - 6', 'L - 7']) await core.setLevelMax(me, lv(c).id, 130); await core.setLevelMax(me, lv('L - 1').id, 40);
const PLACES: [string, string][] = [['Kolkata', 'Behala'], ['Kolkata', 'Gariahat'], ['Kolkata', 'Shyambazar'], ['Howrah', 'Shibpur'], ['Howrah', 'Bally'], ['Hooghly', 'Serampore'], ['Hooghly', 'Chandannagar'], ['North 24 Parganas', 'Barasat'], ['North 24 Parganas', 'Dum Dum'], ['South 24 Parganas', 'Baruipur'], ['Nadia', 'Krishnanagar'], ['East Bardhaman', 'Kalna'], ['West Bardhaman', 'Durgapur'], ['West Bardhaman', 'Asansol'], ['Murshidabad', 'Berhampore'], ['Birbhum', 'Bolpur'], ['North Bengal', 'Siliguri'], ['Odisha', 'Bhubaneswar']];
for (const [i, [z, p]] of PLACES.entries()) await core.saveCentre(me, null, { code: String(i * 3 + 12).padStart(3, '0'), name: `${p} Centre`, kind: i % 6 === 5 ? 'school' : 'centre', zone_id: zone(z), shift_id: look.shifts[i % 2]!.id, contact_person: `${pick(FIRST)} ${pick(LAST)}`, phone: '', email: '', address: p, status: 'active' });
look = await core.lookups(me, ch.id); say('Company, championship and 18 centres ready');
// students come in through the real Excel/CSV import
const LV = ['BASIC', 'L - 1', 'L - 2', 'L - 3', 'L - 4', 'L - 4', 'L - 5', 'L - 5', 'L - 6', 'L - 7', 'V - 1', 'V - 2'], used = new Set<string>(), rows = ['Name,Centre code,Level,Shift,DOB,Guardian name'];
for (let i = 0; i < 640; i++) { const c = pick(look.centres), last = pick(LAST), name = `${pick(FIRST)} ${last}`; if (used.has(name + c.code)) continue; used.add(name + c.code); rows.push([name, c.code, pick(LV), look.shifts.find((s) => s.id === c.shift_id)!.name, `${2012 + Math.floor(rnd() * 8)}-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`, `${pick(FIRST)} ${last}`].join(',')); }
await core.commitImport(me, await core.previewImport(me, ch.id, 'students', 'registrations.csv', new TextEncoder().encode(rows.join('\n'))));
// marks for everyone except Level 1, which is scanned, and a few who are still to be entered
const all = []; for (let p = 1; ; p++) { const d = await core.listStudents(me, { championship: ch.id }, p, 200); all.push(...d.rows); if (all.length >= d.total) break; }
const marks = ['Roll no,Marks']; for (const s of all) if (s.level !== 'L - 1' && rnd() > (s.level.startsWith('V') ? 0.45 : 0.06)) marks.push(`${s.roll_no},${Math.round(s.max_marks * (1 - Math.min(0.75, Math.abs((rnd() + rnd() + rnd()) / 3 - 0.02) * 0.62)))}`);
await core.commitImport(me, await core.previewImport(me, ch.id, 'marks', 'marks-shift-1-and-2.csv', new TextEncoder().encode(marks.join('\n'))));
const B = (l: [number, number][]) => l.map(([min, max], i) => ({ position: i + 1, min, max }));
await core.saveGrades(me, { championship: ch.id, levels: [lv('L - 4').id, lv('L - 5').id], shift: null, bands: B([[128, 130], [123, 127], [118, 122], [111, 117], [101, 110]]) });
await core.saveGrades(me, { championship: ch.id, levels: [lv('L - 6').id, lv('L - 7').id], shift: null, bands: B([[121, 130], [111, 120], [101, 110], [90, 100]]) });
const l2 = lv('L - 2').id; await core.publish(me, { championship: ch.id, level: l2, shift: null }, true);
const one = (await core.listStudents(me, { championship: ch.id, level: lv('L - 4').id }, 1, 1, 'marks')).rows.find((s) => s.marks !== null)!; await core.adjustMarks(me, { registration_id: one.id, marks: Math.min(130, one.marks! + 2), reason: 'Question 12 rechecked by hand' });
say(`${all.length} students, marks and grade tables ready`);
// logins
const c0 = look.centres[0]!, add = (d: object) => core.createLogin(me, d); await add({ name: `${c0.name}`, username: 'centre1', pin: '4826', role: 'centre_admin', centre_id: c0.id }); await add({ name: 'Front desk', username: 'staff1', pin: '4826', role: 'centre_staff', centre_id: c0.id }); await add({ name: 'Paper Examiner', username: 'examiner1', pin: '4826', role: 'examiner' });
await core.signUpCentre({ centre: 'Bright Minds Centre', pin: '5937', confirm: '5937', code: me.org.slug }, 'seed'); // waits for approval
const ctxPending = look.centres[1]!; await core.addStudent({ ...me, role: 'centre_admin', centreId: ctxPending.id, userName: ctxPending.name }, ch.id, { name: 'Oishi Nandi', dob: '2016-04-11', centre_id: ctxPending.id, level_id: lv('L - 1').id, shift_id: look.shifts[1]!.id }).catch((e: Error) => say(`(pending student skipped: ${e.message})`));
// a scanned Level 1 paper with pretend handwriting
const PORT = 8193, ocr = await startOcr(PORT, 'seed'), base = 'http://seed/api/mathscan', ms = createMathScan({ pool, storage: diskStorage(path.resolve(process.env.MATHSCAN_STORAGE_DIR ?? '.data/mathscan')), ocr: httpOcr(`http://127.0.0.1:${PORT}`, 'seed'), host: portalHost(async () => me), basePath: '/api/mathscan' });
try {
  const raw = (m: string, p: string, b?: any) => ms.handle(new Request(`${base}/${p}`, { method: m, body: b instanceof FormData ? b : b ? JSON.stringify(b) : undefined })), call = async (m: string, p: string, b?: any) => { const x = await raw(m, p, b), j = await x.json() as any; if (!x.ok) throw new Error(`${p}: ${j.error?.message}`); return j; };
  const id = (await call('POST', 'exams', { title: 'Level 1 abacus paper', kind: 'abacus', groupRef: lv('L - 1').id, settings: { format: 'vertical', digits: 3, minutes: 10 } })).id; await call('POST', `exams/${id}/generate`, { type: 'add_sub', count: 40, digits: 2, rows: 4, marks: 1, seed: 11 }); await call('POST', `exams/${id}/publish`);
  const kids = (await call('GET', `exams/${id}/learners`)).slice(0, 18), pdf = new Uint8Array(await (await raw('GET', `exams/${id}/sheets.pdf?refs=${kids.map((k: any) => k.ref).join(',')}`)).arrayBuffer()), qs = (await call('GET', `exams/${id}`)).questions as { no: number; answer: string }[];
  const c = await pool.connect(); let layout: any; try { await c.query('begin'); await c.query(`select set_config('mathscan.tenant_id', $1, true)`, [me.org.id]); layout = (await c.query('select layout from mathscan.exams where id=$1', [id])).rows[0].layout; } finally { await c.query('rollback'); c.release(); }
  const pages = kids.flatMap((_: any, k: number) => { const a: Record<string, string> = {}; for (const q of qs) { const x = rnd(); if (x > 0.93) continue; a[q.no] = x > 0.84 ? String(Math.max(1, Number(q.answer) + pick([1, -1, 10, 5]))) : q.answer; } return Array.from({ length: layout.pages }, (_, p) => ({ index: k * layout.pages + p, page: p, answers: a })); });
  const img = fill(pdf, layout.regions, pages, 'photo', 5), cut = 12 * layout.pages; mkdirSync('.data/demo-sheets', { recursive: true }); img.slice(cut).forEach((d, i) => writeFileSync(`.data/demo-sheets/sheet-${i + 1}.jpg`, d));
  const f = new FormData(); img.slice(0, cut).forEach((d, i) => { f.append('file', new Blob([d as BlobPart], { type: 'image/jpeg' }), `sheet-${i + 1}.jpg`); f.append('clientId', crypto.randomUUID()); }); await call('POST', 'scans', f);
  for (;;) { const s = await call('GET', 'scans'); if (!s.counts.working) { say(`${s.items.length} sheets scanned, ${(await call('GET', 'review')).total} answers left for you to check. ${img.length - cut} more pictures to try are in .data/demo-sheets`); break; } await new Promise((ok) => setTimeout(ok, 500)); }
} finally { ocr.kill(); }
say(`\nOrganiser   ${PHONE}   PIN ${PIN}\nCentre      centre1      PIN 4826\nStaff       staff1       PIN 4826\nExaminer    examiner1    PIN 4826`); await pool.end(); process.exit(0);
