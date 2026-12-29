import { OWN, createMathScan, databaseStorage, diskStorage, httpOcr, type Actor, type MathScanHost, type Pupil } from '@nexvora/mathscan';
import { mathscanPermissions } from './permissions';
import { isCentre, ADMINS, AppError, audit, db, demoLevels, notify, pool, recompute, writeMarks, type Ctx } from '@suite/core';

// The only place that knows both products. Remove this package and the portal has no trace of MathScan.
export const MATHSCAN_PATH = '/mathscan', MATHSCAN_API = '/api/mathscan';
const ref = (examId: string) => `mathscan:${examId}`, ctxOf = (a: Actor) => a.host as Ctx, anyOf = (a: Actor): Ctx => ({ ...ctxOf(a), demo: 'on' }); // work on a demo sheet goes on even if someone hides demo data meanwhile

const pupil = (r: any): Pupil => ({ ref: `student:${r.student_id}`, name: r.student.name, code: r.roll_no, scope: r.centre_id, meta: { Centre: `${r.centre.code} ${r.centre.name}`, Shift: r.shift.name, Level: r.level.code } });
export function portalHost(getCtx: (req: Request) => Promise<Ctx | null>): MathScanHost {
  return {
    async authenticate(req) { const c = await getCtx(req); return c && { tenantId: c.org.id, tenantName: c.org.name, userId: c.userId, name: c.userName, permissions: mathscanPermissions(c.role), host: c, scope: isCentre(c.role) ? c.centreId ?? 'none' : undefined }; },
    listGroups: (a) => db(ctxOf(a), async (tx) => (await tx.levels.findMany({ where: { championship: { status: 'active', deleted_at: null } }, include: { championship: true }, orderBy: [{ championship: { year: 'desc' } }, { sort_order: 'asc' }] })).map((l) => ({ ref: l.id, name: `${l.code}, ${l.championship.name} ${l.championship.year}`, maxMarks: Number(l.max_marks) }))),
    hiddenGroups: async (a) => (ctxOf(a).demo === 'on' ? [] : [...await demoLevels(ctxOf(a), ctxOf(a).demo !== 'only'), ...(ctxOf(a).demo === 'only' ? [OWN] : [])]), // the practice login sees no real copies
    /** One row per student, newest registration first. Row policies keep a teacher to the own centre. */
    findPupils: (a, by) => db(ctxOf(a), async (tx) => { const id = 'ref' in by ? by.ref.replace(/^student:/, '') : ''; if ('ref' in by && !/^[0-9a-f-]{36}$/.test(id)) return [];
      const rows = await tx.registrations.findMany({ where: { deleted_at: null, ...('ref' in by ? (by.ref.startsWith('student:') ? { student_id: id } : { id }) : { OR: [{ roll_no: { contains: by.q, mode: 'insensitive' as const } }, { student: { name: { contains: by.q, mode: 'insensitive' as const } } }] }) }, include: { student: true, centre: true, shift: true, level: true }, orderBy: [{ created_at: 'desc' }, { roll_no: 'asc' }], take: 60 });
      return [...new Map(rows.map((r) => [r.student_id, pupil(r)])).values()].slice(0, 20); }),
    places: (a) => db(ctxOf(a), async (tx) => ({ places: (await tx.centres.findMany({ where: { ...(isCentre(ctxOf(a).role) ? { id: ctxOf(a).centreId ?? '00000000-0000-0000-0000-000000000000' } : {}) }, orderBy: { code: 'asc' } })).map((c) => ({ ref: c.id, name: `${c.code} ${c.name}` })), shifts: (await tx.shifts.findMany({ orderBy: { sort_order: 'asc' } })).map((s) => s.name), levels: (await tx.master_levels.findMany({ orderBy: { sort_order: 'asc' } })).map((l) => l.code) })),
    gradeTables: async (a) => { const demo = new Set(await demoLevels(ctxOf(a), true)); return db(ctxOf(a), async (tx) => {
      const rows = await tx.levels.findMany({ where: { championship: { status: 'active', deleted_at: null }, grade_bands: { some: {} } }, include: { grade_bands: { include: { shift: true }, orderBy: { position: 'asc' } } }, orderBy: [{ championship: { year: 'desc' } }, { championship: { created_at: 'desc' } }] });
      return rows.sort((x, y) => Number(demo.has(x.id)) - Number(demo.has(y.id))).flatMap((l) => [...Map.groupBy(l.grade_bands, (b) => b.shift?.name ?? null)].map(([shift, bs]) => ({ ref: l.id, level: l.code, shift, max: Number(l.max_marks), bands: bs.map((b) => ({ position: b.position, min: Number(b.min_marks), max: Number(b.max_marks) })) }))); }); },
    listLearners: (a, groupRef) => db(anyOf(a), async (tx) => (await tx.registrations.findMany({ where: { level_id: groupRef, deleted_at: null, status: 'approved' }, include: { student: true, centre: { include: { zone: true } }, shift: true }, orderBy: [{ shift: { sort_order: 'asc' } }, { roll_no: 'asc' }] }))
      .map((r) => ({ ref: r.id, name: r.student.name, code: r.roll_no, meta: { Shift: r.shift.name, Centre: `${r.centre.code} ${r.centre.name}`, Zone: r.centre.zone.name } }))),
    async onResult(a, r, { overwrite }) {
      const c = anyOf(a);
      await db(c, async (tx) => {
        const old = await tx.results.findUnique({ where: { registration_id: r.learnerRef } }), live = old && !old.deleted_at, same = live && Number(old.original_marks) === r.marks;
        if (live && same && old.external_ref === ref(r.examId)) return; // already delivered; keeps any later adjustment
        if (live && !overwrite) {
          if (old.external_ref !== ref(r.examId)) throw new AppError(`This student already has ${old.marks} marks from ${old.source === 'external' ? 'another scanned exam' : old.source === 'import' ? 'a file' : 'manual entry'}. Use "Replace marks" to overwrite.`);
          if (old.adjust_reason) throw new AppError(`The marks were adjusted to ${old.marks} (${old.adjust_reason}). Use "Replace marks" to overwrite.`);
          if (old.published_at) throw new AppError(`The result is already published with ${old.marks} marks. Use "Replace marks" to overwrite.`);
        }
        const w = await writeMarks(tx, c, r.learnerRef, r.marks, 'external', ref(r.examId)); await recompute(tx, w.championship, w.level);
        await audit(tx, c, 'marks.scanned', 'result', w.result.id, { exam: r.examTitle, marks: r.marks, from: live ? Number(old.marks) : null, overwrite });
      }).catch((e) => { const m = /Marks [\d.]+ are above the maximum [\d.]+/.exec(String(e?.message)); throw m ? new AppError(m[0]) : e instanceof AppError ? e : (console.error(e), new AppError('The portal could not save the marks.')); });
    },
    async onResultWithdrawn(a, r) {
      await db(anyOf(a), async (tx) => { const old = await tx.results.findUnique({ where: { registration_id: r.learnerRef }, include: { registration: true } });
        if (!old || old.deleted_at || old.external_ref !== ref(r.examId)) return; // never touch marks MathScan did not write
        if (old.published_at) throw new AppError('This result is published. Unpublish it in Results first.');
        await tx.results.update({ where: { id: old.id }, data: { deleted_at: new Date(), position: null, position_source: 'computed', override_reason: null } }); await recompute(tx, old.championship_id, old.registration.level_id); await audit(tx, ctxOf(a), 'marks.scan_reopened', 'result', old.id); });
    },
    notify: async (a, n) => { if (isCentre(ctxOf(a).role)) return; // a teacher sees it on the own screen
       if (n.groupRef && (await demoLevels(ctxOf(a), true)).includes(n.groupRef)) return; await db(ctxOf(a), async (tx) => { if (n.userId && await tx.memberships.findFirst({ where: { user_id: n.userId, demo: true } })) return; await notify(tx, ctxOf(a), { to: [...ADMINS, 'examiner'], kind: 'mathscan', title: n.title, body: n.body, href: `${MATHSCAN_PATH}/${n.path}`, key: `mathscan:${n.kind}` }); }); },
  };
}
const g = globalThis as unknown as { __mathscan?: ReturnType<typeof createMathScan> };
export function mountMathScan(getCtx: (req: Request) => Promise<Ctx | null>, background: (work: () => Promise<void>) => void) {
  return (g.__mathscan ??= createMathScan({ pool, storage: (process.env.MATHSCAN_STORAGE ?? (process.env.VERCEL ? 'database' : 'disk')) === 'database' ? databaseStorage(pool) : diskStorage(process.env.MATHSCAN_STORAGE_DIR ?? '.data/mathscan'), ocr: httpOcr(process.env.OCR_URL ?? 'http://127.0.0.1:8190', process.env.OCR_TOKEN ?? ''), host: portalHost(getCtx), basePath: MATHSCAN_API, background }));
}
