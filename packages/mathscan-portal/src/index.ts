import { LOOSE, OWN, createMathScan, databaseStorage, diskStorage, httpOcr, type Actor, type MathScanHost, type Pupil } from '@nexvora/mathscan';
import { mathscanPermissions } from './permissions';
import { addStudent, isCentre, ADMINS, AppError, audit, db, demoLevels, notify, pool, recompute, writeMarks, type Ctx } from '@suite/core';

// The only place that knows both products. Remove this package and the portal has no trace of MathScan.
export const MATHSCAN_PATH = '/mathscan', MATHSCAN_API = '/api/mathscan';
const ref = (examId: string) => `mathscan:${examId}`, ctxOf = (a: Actor) => a.host as Ctx, anyOf = (a: Actor): Ctx => ({ ...ctxOf(a), demo: 'on' }); // work on a demo sheet goes on even if someone hides demo data meanwhile

const pupil = (r: any): Pupil => ({ ref: `student:${r.student_id}`, name: r.student.name, code: r.roll_no, scope: r.centre_id, meta: { Centre: `${r.centre.code} ${r.centre.name}`, Shift: r.shift.name, Level: r.level.code, Zone: r.centre.zone.name }, result: r.result && !r.result.deleted_at ? { marks: Number(r.result.marks), max: Number(r.level.max_marks), published: !!r.result.published_at } : null });
const WITH = { student: true, centre: { include: { zone: true } }, shift: true, level: true, result: true } as const, running = { status: 'active', deleted_at: null } as const;
const register = (s: any, c: any): Pupil => ({ ref: `student:${s.id}`, name: s.name, code: s.class_code ?? '', scope: c.id, meta: { Centre: `${c.code} ${c.name}`, ...(s.class_level && { Level: s.class_level }), Zone: c.zone.name } });
const STUDENT = 'student:';
const newest = (tx: any): Promise<{ id: string; levels: { id: string; code: string }[] } | null> => tx.championships.findFirst({ where: running, include: { levels: { orderBy: { sort_order: 'asc' } } }, orderBy: [{ demo: 'asc' }, { year: 'desc' }, { created_at: 'desc' }] });
/** Coded sheets name the registration. A paper without codes names the student, whose registration must be in the level of that paper. */
async function entry(tx: any, learner: string, level: string): Promise<string> { if (!learner.startsWith(STUDENT)) { if (/^[0-9a-f-]{36}$/.test(learner)) return learner; throw new AppError('This name was typed. Reopen the copy and choose the registered student.'); }
  const l = await tx.levels.findUniqueOrThrow({ where: { id: level }, include: { championship: true } }), g = await tx.registrations.findFirst({ where: { championship_id: l.championship_id, student_id: learner.slice(STUDENT.length), deleted_at: null }, include: { level: true } });
  if (!g) throw new AppError(`This student is not registered for ${l.championship.name} ${l.championship.year}.`); if (g.level_id !== level) throw new AppError(`This student is registered in ${g.level.code}, but the paper is for ${l.code}.`); return g.id; }
export function portalHost(getCtx: (req: Request) => Promise<Ctx | null>): MathScanHost {
  return {
    async authenticate(req) { const c = await getCtx(req); return c && { tenantId: c.org.id, tenantName: c.org.name, userId: c.userId, name: c.userName, permissions: mathscanPermissions(c.role), host: c, scope: isCentre(c.role) ? c.centreId ?? 'none' : undefined, own: c.role === 'examiner' }; },
    listGroups: (a) => db(ctxOf(a), async (tx) => (await tx.levels.findMany({ where: { championship: { status: 'active', deleted_at: null } }, include: { championship: true }, orderBy: [{ championship: { year: 'desc' } }, { sort_order: 'asc' }] })).map((l) => ({ ref: l.id, name: `${l.code}, ${l.championship.name} ${l.championship.year}`, maxMarks: Number(l.max_marks) }))),
    hiddenGroups: async (a) => { const c = ctxOf(a); if (c.demo === 'on') return []; const hide = await demoLevels(c, c.demo !== 'only'); if (c.demo === 'only') return hide.length ? [...hide, OWN] : []; // the practice login sees no real copies
      if (!hide.length || !['owner', 'admin'].includes(c.role)) return hide; const real = await db(c, async (tx) => await tx.centres.count() + await tx.championships.count({ where: { deleted_at: null } })); return real ? hide : [...hide, OWN, LOOSE]; }, // nothing but demo data, and it is hidden
    /** One row per student, newest registration first. Row policies keep a teacher to the own centre. */
    findPupils: (a, by) => db(ctxOf(a), async (tx) => { const id = 'ref' in by ? by.ref.replace(/^student:/, '') : ''; if ('ref' in by && !/^[0-9a-f-]{36}$/.test(id)) return [];
      const own = await tx.students.findMany({ where: { deleted_at: null, registrations: { none: {} }, ...('ref' in by ? { id: by.ref.startsWith('student:') ? id : '00000000-0000-0000-0000-000000000000' } : { OR: [{ name: { contains: by.q, mode: 'insensitive' as const } }, { class_code: { contains: by.q, mode: 'insensitive' as const } }] }) }, orderBy: { name: 'asc' }, take: 20 }); // the class register: taught at a centre, in no championship
      const homes = new Map((await tx.centres.findMany({ where: { id: { in: own.map((s) => s.home_centre_id) } }, include: { zone: true } })).map((c) => [c.id, c]));
      const rows = await tx.registrations.findMany({ where: { deleted_at: null, ...('ref' in by ? (by.ref.startsWith('student:') ? { student_id: id } : { id }) : { OR: [{ roll_no: { contains: by.q, mode: 'insensitive' as const } }, { student: { name: { contains: by.q, mode: 'insensitive' as const } } }] }) }, include: WITH, orderBy: [{ created_at: 'desc' }, { roll_no: 'asc' }], take: 60 });
      return [...own.filter((s) => homes.has(s.home_centre_id)).map((s) => register(s, homes.get(s.home_centre_id))), ...new Map(rows.map((r) => [r.student_id, pupil(r)])).values()].slice(0, 20); }),
    roster: (a) => db(ctxOf(a), async (tx) => { const regs = await tx.registrations.findMany({ where: { deleted_at: null, championship: running }, include: WITH, orderBy: { created_at: 'desc' }, take: 20000 }), own = await tx.students.findMany({ where: { deleted_at: null, registrations: { none: {} } }, take: 20000 }), homes = own.length ? new Map((await tx.centres.findMany({ include: { zone: true } })).map((c) => [c.id, c])) : new Map();
      return [...new Map(regs.reverse().map((r) => [r.student_id, pupil(r)])).values(), ...own.filter((s) => homes.has(s.home_centre_id)).map((s) => register(s, homes.get(s.home_centre_id)))]; }),
    /** The newest running championship the student is entered in. */
    cupOf: (a, learner) => db(anyOf(a), async (tx) => { const r = await tx.registrations.findFirst({ where: { student_id: learner.slice(STUDENT.length), deleted_at: null, championship: running }, include: { level: true, championship: true }, orderBy: { created_at: 'desc' } }); return r && { ref: r.level_id, name: `${r.level.code}, ${r.championship.name} ${r.championship.year}`, maxMarks: Number(r.level.max_marks) }; }),
    /** An examiner may enter a student who sits in front of them; the change log names the examiner. */
    async addPupil(a, d) { const c: Ctx = { ...ctxOf(a), role: 'admin' }, at = await db(c, async (tx) => { const h = await newest(tx); if (!h) throw new AppError('There is no running championship to add the student to.'); const [level, shift] = [h.levels.find((l) => l.code === d.level), await tx.shifts.findFirst({ where: { name: d.shift } })]; if (!level) throw new AppError('Choose the level.'); if (!shift) throw new AppError('Choose the shift.'); return { h: h.id, level_id: level.id, shift_id: shift.id }; });
      const { id } = await addStudent(c, at.h, { name: d.name, roll_no: d.code, centre_id: d.place, level_id: at.level_id, shift_id: at.shift_id }); return db(c, async (tx) => pupil(await tx.registrations.findUniqueOrThrow({ where: { id }, include: WITH }))); },
    notFor: (a, learner, level) => db(anyOf(a), (tx) => entry(tx, learner, level)).then(() => null, (e) => { if (e instanceof AppError) return e.message; throw e; }),
    places: (a) => db(ctxOf(a), async (tx) => ({ places: (await tx.centres.findMany({ where: { ...(isCentre(ctxOf(a).role) ? { id: ctxOf(a).centreId ?? '00000000-0000-0000-0000-000000000000' } : {}) }, orderBy: { code: 'asc' }, include: { zone: true } })).map((c) => ({ ref: c.id, name: `${c.code} ${c.name}`, zone: c.zone.name })), shifts: (await tx.shifts.findMany({ orderBy: { sort_order: 'asc' } })).map((s) => s.name), levels: (await tx.master_levels.findMany({ orderBy: { sort_order: 'asc' } })).map((l) => l.code), zones: (await tx.zones.findMany({ orderBy: { name: 'asc' } })).map((z) => z.name), ...(!isCentre(ctxOf(a).role) && { cup: (await newest(tx))?.levels.map((l) => l.code) }) })),
    gradeTables: async (a) => { const demo = new Set(await demoLevels(ctxOf(a), true)); return db(ctxOf(a), async (tx) => {
      const rows = await tx.levels.findMany({ where: { championship: { status: 'active', deleted_at: null }, grade_bands: { some: {} } }, include: { grade_bands: { include: { shift: true }, orderBy: { position: 'asc' } } }, orderBy: [{ championship: { year: 'desc' } }, { championship: { created_at: 'desc' } }] });
      return rows.sort((x, y) => Number(demo.has(x.id)) - Number(demo.has(y.id))).flatMap((l) => [...Map.groupBy(l.grade_bands, (b) => b.shift?.name ?? null)].map(([shift, bs]) => ({ ref: l.id, classOnly: l.rank_by === 'marks', level: l.code, shift, max: Number(l.max_marks), bands: bs.map((b) => ({ position: b.position, min: Number(b.min_marks), max: Number(b.max_marks) })) }))); }); },
    listLearners: (a, groupRef) => db(anyOf(a), async (tx) => (await tx.registrations.findMany({ where: { level_id: groupRef, deleted_at: null, status: 'approved' }, include: { student: true, centre: { include: { zone: true } }, shift: true }, orderBy: [{ shift: { sort_order: 'asc' } }, { roll_no: 'asc' }] }))
      .map((r) => ({ ref: r.id, name: r.student.name, code: r.roll_no, meta: { Shift: r.shift.name, Centre: `${r.centre.code} ${r.centre.name}`, Zone: r.centre.zone.name } }))),
    async onResult(a, r, { overwrite }) {
      const c = anyOf(a);
      await db(c, async (tx) => {
        const reg = await entry(tx, r.learnerRef, r.groupRef), old = await tx.results.findUnique({ where: { registration_id: reg } }), live = old && !old.deleted_at, same = live && Number(old.original_marks) === r.marks;
        if (live && same && old.external_ref === ref(r.examId)) return; // already delivered; keeps any later adjustment
        if (live && !overwrite) {
          if (old.external_ref !== ref(r.examId)) throw new AppError(`This student already has ${old.marks} marks from ${old.source === 'external' ? 'another scanned exam' : old.source === 'import' ? 'a file' : 'manual entry'}. Use "Replace marks" to overwrite.`);
          if (old.adjust_reason) throw new AppError(`The marks were adjusted to ${old.marks} (${old.adjust_reason}). Use "Replace marks" to overwrite.`);
          if (old.published_at) throw new AppError(`The result is already published with ${old.marks} marks. Use "Replace marks" to overwrite.`);
        }
        const w = await writeMarks(tx, c, reg, r.marks, 'external', ref(r.examId)); await recompute(tx, w.championship, w.level);
        await audit(tx, c, 'marks.scanned', 'result', w.result.id, { exam: r.examTitle, marks: r.marks, from: live ? Number(old.marks) : null, overwrite });
      }).catch((e) => { const m = /Marks [\d.]+ are above the maximum [\d.]+/.exec(String(e?.message)); throw m ? new AppError(m[0]) : e instanceof AppError ? e : (console.error(e), new AppError('The portal could not save the marks.')); });
    },
    async onResultWithdrawn(a, r) {
      await db(anyOf(a), async (tx) => { const old = await tx.results.findFirst({ where: r.learnerRef.startsWith(STUDENT) ? { external_ref: ref(r.examId), registration: { student_id: r.learnerRef.slice(STUDENT.length) } } : { registration_id: r.learnerRef }, include: { registration: true } });
        if (!old || old.deleted_at || old.external_ref !== ref(r.examId)) return; // never touch marks MathScan did not write
        if (old.published_at) throw new AppError('This result is published. Unpublish it in Results first.');
        await tx.results.update({ where: { id: old.id }, data: { deleted_at: new Date(), position: null, position_source: 'computed', override_reason: null } }); await recompute(tx, old.championship_id, old.registration.level_id); await audit(tx, ctxOf(a), 'marks.scan_reopened', 'result', old.id); });
    },
    notify: async (a, n) => { if (isCentre(ctxOf(a).role)) return; // a teacher sees it on the own screen
       if (n.groupRef && (await demoLevels(ctxOf(a), true)).includes(n.groupRef)) return; await db(ctxOf(a), async (tx) => { if (n.userId && await tx.memberships.findFirst({ where: { user_id: n.userId, demo: true } })) return; await notify(tx, ctxOf(a), { to: [...ADMINS], kind: 'mathscan', title: n.title, body: n.body, href: `${MATHSCAN_PATH}/${n.path}`, key: `mathscan:${n.kind}` }); }); },
  };
}
const g = globalThis as unknown as { __mathscan?: ReturnType<typeof createMathScan> };
export function mountMathScan(getCtx: (req: Request) => Promise<Ctx | null>, background: (work: () => Promise<void>) => void) {
  return (g.__mathscan ??= createMathScan({ pool, storage: (process.env.MATHSCAN_STORAGE ?? (process.env.VERCEL ? 'database' : 'disk')) === 'database' ? databaseStorage(pool) : diskStorage(process.env.MATHSCAN_STORAGE_DIR ?? '.data/mathscan'), ocr: httpOcr(process.env.OCR_URL ?? 'http://127.0.0.1:8190', process.env.OCR_TOKEN ?? ''), host: portalHost(getCtx), basePath: MATHSCAN_API, background }));
}
