'use server';
import * as core from '@suite/core';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { clientIp, getCtx, getUser } from './session';

export type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
const ONE_YEAR = { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 31536000 } as const;
async function safe<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try { return { ok: true, data: await fn() }; } catch (e: any) {
    if (e instanceof core.AppError) return { ok: false, error: e.message };
    if (Array.isArray(e?.issues)) return { ok: false, error: e.issues[0]?.message ?? 'Check the form.' };
    if (e?.code === 'P2025') return { ok: false, error: 'This item was not found. It may have been removed.' };
    console.error(e); return { ok: false, error: 'Something went wrong. Please try again.' };
  }
}
const run = <T>(fn: (c: core.Ctx) => Promise<T>) => safe(async () => { const c = await getCtx(); if (!c) throw new core.AppError('Please sign in again.', 401); const r = await fn(c); revalidatePath('/', 'layout'); return r; });
const obj = (f: FormData) => Object.fromEntries([...f.keys()].map((k) => [k, k === 'shift_ids' ? f.getAll(k).filter(Boolean) : f.get(k)]));

// ---- signing in ----
/** Keeps the PIN, sealed, on this device only (see myPin). The super admin's password is never kept. */
const holdPin = async (u: { id: string; super: boolean }, pin: string) => { const c = await cookies(); if (u.super) c.set('pin', '', { path: '/account', maxAge: 0 }); else c.set('pin', core.sealPin(u.id, pin), { ...ONE_YEAR, path: '/account', secure: (await headers()).get('x-forwarded-proto') === 'https' }); };
export const signIn = async (id: string, pin: string) => safe(async () => { const r = await core.signIn(id, pin, await clientIp(), await headers()); await holdPin(r, pin); (await cookies()).delete('org'); (await cookies()).delete('champ'); return r; });
export const signUp = async (f: FormData) => safe(async () => { await core.signUp(obj(f), await clientIp()); await holdPin(await core.signIn(String(f.get('phone')), String(f.get('pin')), await clientIp(), await headers()), String(f.get('pin'))); });
export const signUpCentre = async (f: FormData) => safe(async () => { const r = await core.signUpCentre(obj(f), await clientIp()); await holdPin(await core.signIn(r.username, String(f.get('pin')), await clientIp(), await headers()), String(f.get('pin'))); return r; });
export const signOut = async () => safe(async () => { await core.auth.api.signOut({ headers: await headers() }); (await cookies()).set('pin', '', { path: '/account', maxAge: 0 }); (await cookies()).delete('org'); (await cookies()).delete('champ'); });
const me = async () => { const u = await getUser(); if (!u) throw new core.AppError('Please sign in again.', 401); return u; };
export const changePin = async (f: FormData) => safe(async () => { const u = await me(); if (f.get('next') !== f.get('confirm')) throw new core.AppError('The two new entries are not the same.'); await core.changeOwnPin(u, u.token, String(f.get('current')), String(f.get('next'))); await holdPin(u, String(f.get('next'))); revalidatePath('/account'); });
export const saveContact = async (f: FormData) => safe(async () => { const u = await me(); await core.setContact(u.id, String(f.get('email') ?? '')); revalidatePath('/account'); });
export const openOrg = async (id: string) => safe(async () => { (await cookies()).set('org', id, ONE_YEAR); (await cookies()).delete('champ'); revalidatePath('/', 'layout'); });
export const leaveOrg = async () => safe(async () => { (await cookies()).delete('org'); (await cookies()).delete('champ'); revalidatePath('/', 'layout'); });
export const orgStatus = async (id: string, s: 'active' | 'suspended') => safe(async () => { await core.setOrgStatus((await me()).id, id, s); revalidatePath('/platform'); });
export const openChampionship = async (id: string) => safe(async () => { (await cookies()).set('champ', id, ONE_YEAR); revalidatePath('/', 'layout'); });
/** Demo data on opens the demo championship; off goes back to the real one. */
export const setDemo = async (on: boolean) => run(async (c) => { const id = await core.setDemo(c, on), k = await cookies(); if (id) k.set('champ', id, ONE_YEAR); else k.delete('champ'); });

// ---- setup ----
export const createChampionship = async (d: unknown) => run(async (c) => { const h = await core.createChampionship(c, d); (await cookies()).set('champ', h.id, ONE_YEAR); return h.id; });
export const updateChampionship = async (id: string, d: unknown) => run((c) => core.updateChampionship(c, id, d));
export const bringStudents = async (d: unknown, commit: boolean) => run((c) => core.bringStudents(c, d, commit));
export const updateOrg = async (f: FormData) => run((c) => core.updateOrg(c, obj(f)));
export const saveBrand = async (f: FormData) => run(async (c) => { const l = f.get('logo'); await core.saveBrand(c, { primary_color: String(f.get('primary_color')), logo: l instanceof File && l.size ? new Uint8Array(await l.arrayBuffer()) : f.get('remove') ? null : undefined }); });
export const addMasterLevel = async (code: string) => run(async (c) => { await core.addMasterLevel(c, code); });
export const addLevel = async (ch: string, master: string, max: number) => run((c) => core.addLevel(c, ch, master, max));
export const setLevelMax = async (id: string, max: string) => run((c) => core.setLevelMax(c, id, max));
export const removeLevel = async (id: string) => run((c) => core.removeLevel(c, id));
export const saveZone = async (id: string | null, name: string) => run((c) => core.saveZone(c, id, name));
export const removeZone = async (id: string) => run((c) => core.removeZone(c, id));
export const saveShift = async (ch: string | null, id: string | null, f: FormData) => run((c) => core.saveShiftDay(c, ch, id, obj(f)));
export const saveHall = async (ch: string, id: string | null, d: unknown) => run((c) => core.saveHall(c, ch, id, d));
export const removeHall = async (id: string) => run((c) => core.removeHall(c, id));
export const removeShift = async (id: string) => run((c) => core.removeShift(c, id));
export const deleteCentre = async (id: string) => run((c) => core.deleteCentre(c, id));
export const saveCentre = async (id: string | null, f: FormData) => run((c) => core.saveCentre(c, id, obj(f)));

// ---- logins ----
export const createLogin = async (f: FormData) => run((c) => core.createLogin(c, obj(f)));
export const createCentreLogins = async (o: { prefix: string; pins: 'keep' | 'missing' | 'all' }) => run((c) => core.createCentreLogins(c, o));
export const createExaminers = async (count: number) => run((c) => core.createExaminers(c, { count }));
export const saveExaminer = async (id: string, f: FormData) => run(async (c) => { await core.renameLogin(c, id, f.get('name')); await core.updateLogin(c, id, { role: 'examiner', shift_ids: f.getAll('shift_ids').filter(Boolean) }); });
export const updateLogin = async (id: string, f: FormData) => run((c) => core.updateLogin(c, id, obj(f)));
export const resetPin = async (id: string) => run((c) => core.resetPin(c, id));
export const removeLogin = async (id: string) => run((c) => core.removeLogin(c, id));

// ---- a centre's own class and teachers ----
export const saveMyContact = async (f: FormData) => run((c) => core.saveMyContact(c, obj(f)));
export const savePupil = async (id: string | null, f: FormData) => run((c) => core.savePupil(c, id, obj(f)));
export const removePupil = async (id: string) => run((c) => core.removePupil(c, id));
export const importPupils = async (f: FormData) => run(async (c) => { const file = f.get('file'); if (!(file instanceof File) || !file.size) throw new core.AppError('Choose a file.'); return core.importPupils(c, file.name, new Uint8Array(await file.arrayBuffer()), String(f.get('centre_id') ?? '') || undefined); });
export const addTeacher = async (f: FormData) => run((c) => core.addTeacher(c, obj(f)));
export const newTeacherPin = async (id: string) => run((c) => core.newTeacherPin(c, id));
export const removeTeacher = async (id: string) => run((c) => core.removeTeacher(c, id));

// ---- students ----
export const savePhotos = async (ch: string, f: FormData) => run(async (c) => core.savePhotos(c, ch, await Promise.all(f.getAll('photo').filter((x): x is File => x instanceof File).map(async (x) => ({ roll: x.name, data: new Uint8Array(await x.arrayBuffer()) })))));
export const removePhoto = async (student: string) => run((c) => core.removePhoto(c, student));
export const changeMany = async (ch: string, d: unknown) => run((c) => core.changeMany(c, ch, d));
export const saveStudent = async (ch: string, id: string | null, f: FormData) => run(async (c) => { const d = { ...obj(f), consent: f.get('consent') === 'on' }; if (id) { await core.updateStudent(c, id, d); return null; } return (await core.addStudent(c, ch, d)).roll; });
export const setStatus = async (ids: string[], s: 'approved' | 'pending') => run((c) => core.setStatus(c, ids, s));
export const archiveStudent = async (id: string) => run((c) => core.archiveStudent(c, id));
export const uploadImport = async (ch: string, kind: core.Kind, f: FormData) => run(async (c) => { const file = f.get('file'); if (!(file instanceof File) || !file.size) throw new core.AppError('Choose a file.'); return core.previewImport(c, ch, kind, file.name, new Uint8Array(await file.arrayBuffer())); });
export const importCentres = async (o: { zone?: string; update?: boolean; save?: boolean }, f: FormData) => run(async (c) => { const file = f.get('file'); if (!(file instanceof File) || !file.size) throw new core.AppError('Choose a file.'); return core.importCentres(c, file.name, new Uint8Array(await file.arrayBuffer()), o); });
export const saveCentrePhone = async (id: string, phone: string) => run((c) => core.saveCentrePhone(c, id, phone));
export const importCentrePhones = async (f: FormData) => run(async (c) => { const file = f.get('file'); if (!(file instanceof File) || !file.size) throw new core.AppError('Choose a file.'); return core.importCentrePhones(c, file.name, new Uint8Array(await file.arrayBuffer())); });
export const commitImport = async (id: string) => run((c) => core.commitImport(c, id));
export const rollbackImport = async (id: string) => run((c) => core.rollbackImport(c, id));

// ---- marks, grades, results ----
export const findStudent = async (ch: string, roll: string) => safe(async () => { const c = await getCtx(); if (!c) throw new core.AppError('Please sign in again.'); const r = await core.listStudents(c, { championship: ch, q: roll }, 1, 8); return r.rows; });
export const enterMarks = async (registration_id: string, marks: string, position?: string) => run((c) => core.enterMarks(c, { registration_id, marks, position }));
export const removeMarks = async (id: string) => run((c) => core.removeMarks(c, id));
export const adjustMarks = async (registration_id: string, marks: string, reason: string) => run((c) => core.adjustMarks(c, { registration_id, marks, reason }));
export const bulkAdjust = async (d: unknown, commit: boolean) => run((c) => core.bulkAdjust(c, d, commit));
export const revertAdjust = async (ch: string, level: string, id: string | null) => run((c) => core.revertAdjust(c, ch, level, id));
export const previewGrades = async (d: unknown) => safe(async () => core.previewGrades((await getCtx())!, d));
export const saveGrades = async (d: unknown) => run((c) => core.saveGrades(c, d));
export const removeGrades = async (ch: string, levels: string[], shift: string | null) => run((c) => core.removeGrades(c, ch, levels, shift));
export const setRankBy = async (ch: string, levels: string[], by: 'table' | 'marks') => run((c) => core.setRankBy(c, ch, levels, by));
export const setRankingRule = async (ch: string, rule: unknown) => run((c) => core.setRankingRule(c, ch, rule));
export const overridePosition = async (registration_id: string, position: string, reason: string) => run((c) => core.overridePosition(c, { registration_id, position, reason }));
export const clearOverride = async (id: string) => run((c) => core.clearOverride(c, id));
export const publish = async (d: unknown, on: boolean) => run((c) => core.publish(c, d, on));
export const markRead = async (id: string | null) => run((c) => core.markRead(c, id));
export const lookupResult = async (slug: string, roll: string, dob: string) => safe(async () => core.publicResult(await clientIp(), slug, roll, dob));
