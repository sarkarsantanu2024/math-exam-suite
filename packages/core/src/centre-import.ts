import { tableCsv, tablesXlsx } from '@nexvora/print';
import { z } from 'zod';
import { AppError, audit, db, need, type Ctx } from './db';
import { addsDemo } from './demo';
import { readRows, shiftKey, type ImportCol } from './imports';
import { Phone } from './people';
import { CENTRE_KINDS, levelKey } from './setup';

const COLS: ImportCol[] = [
  { key: 'code', label: 'Centre Code', names: ['centrecode', 'centercode', 'code'], required: true, sample: '035' }, { key: 'name', label: 'Centre Name', names: ['centrename', 'centername', 'name', 'centre', 'center'], required: true, sample: 'MMA Kandi' }, { key: 'zone', label: 'Zone', names: ['zone', 'zonename'], required: true, sample: 'Murshidabad' },
  { key: 'shift', label: 'Shift', names: ['shift', 'usualshift'], sample: '' }, { key: 'kind', label: 'Type', names: ['type', 'kind', 'centretype'], sample: '' }, { key: 'contact', label: 'Contact person', names: ['contactperson', 'contact', 'contactname'], sample: '' }, { key: 'phone', label: 'Phone', names: ['phone', 'mobile', 'phoneno', 'phonenumber', 'mobileno'], sample: '' }, { key: 'email', label: 'Email', names: ['email', 'emailid'], sample: '' }, { key: 'address', label: 'Address', names: ['address'], sample: '' }];
const SAMPLE = [['001', 'Salt Lake Centre', 'Kolkata', 'Shift 1', 'Centre', 'Mita Roy', '9800000001', 'saltlake@example.com', '12 Lake Road, Salt Lake'], ['002', 'Howrah Maidan Centre', 'Howrah', 'Shift 2', 'Centre', 'Arun Das', '9800000002', '', '5 Station Road, Howrah'], ['003', 'Chinsurah Public School', 'Hooghly', 'Shift 1', 'School', 'Rina Pal', '9800000003', '', '']].map((r) => Object.fromEntries(COLS.map((c, i) => [c.key, r[i]!])));
const sheet = { title: 'Centres', columns: COLS, rows: SAMPLE };
export const centreTemplate = () => tablesXlsx([sheet]);
/** The same list as CSV. */
export const centreSample = () => tableCsv(sheet);

/** Checks a list of centres and, with `save`, stores the good rows. A centre that is already there only gets a new name or zone when `update` is set. */
export async function importCentres(ctx: Ctx, filename: string, file: Uint8Array, opts: unknown = {}) { need(ctx, 'setup.manage');
  const o = z.object({ zone: z.union([z.uuid(), z.literal('')]).optional(), update: z.boolean().optional(), save: z.boolean().optional() }).parse(opts), raw = await readRows(COLS, filename, file);
  // Excel turns 036 into 36. When other codes in the file are longer, short ones get their zeros back.
  const wide = Math.max(0, ...raw.map((r) => (/^\d+$/.test(r.code!) ? r.code!.length : 0))); let padded = 0;
  for (const r of raw) if (/^\d+$/.test(r.code!) && r.code!.length < wide) { r.code = r.code!.padStart(wide, '0'); padded++; }
  return db(ctx, async (tx) => {
    const zones = await tx.zones.findMany(), zoneBy = new Map(zones.map((x) => [levelKey(x.name), x])), fallback = zones.find((x) => x.id === o.zone), shifts = new Map((await tx.shifts.findMany()).map((s) => [shiftKey(s.name), s.id])), have = new Map((await tx.centres.findMany()).map((c) => [c.code.toUpperCase(), c])), zoneName = new Map(zones.map((x) => [x.id, x.name]));
    const bad: { row: number; code: string; name: string; errors: string[] }[] = [], add: any[] = [], change: { id: string; code: string; name: string; zone_id: string; from: string; to: string }[] = [], reach: { id: string; contact_person?: string; phone?: string; email?: string }[] = [], seen = new Set<string>(); let same = 0, noZone = 0;
    raw.forEach((r, i) => { const errors: string[] = [], code = r.code!, key = code.toUpperCase(), old = have.get(key), zone = r.zone ? zoneBy.get(levelKey(r.zone)) : (fallback ?? (old && zones.find((x) => x.id === old.zone_id))), shift = r.shift ? shifts.get(shiftKey(r.shift)) : null, kind = r.kind ? Object.keys(CENTRE_KINDS).find((k) => k === r.kind!.toLowerCase()) : 'centre';
      if (r.name!.length < 2) errors.push('Centre name is missing'); else if (r.name!.length > 100) errors.push('Centre name is longer than 100 letters');
      if (!code) errors.push('Centre code is missing'); else if (code.length > 12) errors.push('Centre code is longer than 12 letters'); else if (seen.has(key)) errors.push(`Centre code ${code} is repeated in the file`); seen.add(key);
      if (!zone) { if (r.zone) errors.push(`Zone ${r.zone} is not in Setup`); else { errors.push('Zone is empty'); noZone++; } }
      if (shift === undefined) errors.push(`Shift ${r.shift} is not known`); if (!kind) errors.push(`Type ${r.kind} is not known`); if (r.email && !z.email().safeParse(r.email).success) errors.push(`Email ${r.email} is not valid`);
      if (errors.length) { bad.push({ row: i + 2, code, name: r.name!, errors }); return; }
      if (old) { const more = { ...(!old.contact_person && r.contact && { contact_person: r.contact.slice(0, 80) }), ...(!old.phone && r.phone && { phone: r.phone.slice(0, 20) }), ...(!old.email && r.email && { email: r.email }) }; /* fills empty places only */ if (Object.keys(more).length) reach.push({ id: old.id, ...more }); if (old.name === r.name && old.zone_id === zone!.id) same++; else change.push({ id: old.id, code: old.code, name: r.name!, zone_id: zone!.id, from: `${old.name}, ${zoneName.get(old.zone_id)}`, to: `${r.name}, ${zone!.name}` }); return; }
      add.push({ org_id: ctx.org.id, code, name: r.name, kind, zone_id: zone!.id, shift_id: shift, contact_person: r.contact!.slice(0, 80) || null, phone: r.phone!.slice(0, 20) || null, email: r.email || null, address: r.address!.slice(0, 300) || null }); });
    let updated = 0;
    if (o.save) { if (!add.length && !reach.length && !(o.update && change.length)) throw new AppError('There is nothing new to save in this file.');
      if (add.length) { const demo = await addsDemo(tx, ctx); await tx.centres.createMany({ data: add.map((c) => ({ ...c, demo })) }); }
      if (o.update) for (const c of change) { await tx.centres.update({ where: { id: c.id }, data: { name: c.name, zone_id: c.zone_id } }); updated++; }
      for (const { id, ...data } of reach) await tx.centres.update({ where: { id }, data });
      await audit(tx, ctx, 'import.centres', 'centre', null, { file: filename.slice(0, 120), added: add.length, updated }); }
    return { total: raw.length, add: add.length, sample: add.slice(0, 5).map((c) => ({ code: c.code as string, name: c.name as string, zone: zoneName.get(c.zone_id)! })), /** centres already there that get a contact, phone or email they did not have */ reach: reach.length, change: change.map(({ code, from, to }) => ({ code, from, to })), same, bad, noZone, padded, updated, saved: !!o.save };
  }, 60_000).catch((e: any) => { if (e?.code === 'P2002' || /duplicate key/i.test(String(e?.message))) throw new AppError('One of these centre codes was added in the meantime. Check the file again.'); throw e; });
}
export type CentreImportResult = Awaited<ReturnType<typeof importCentres>>;

/** The WhatsApp number of one centre. Empty takes it away. */
export const saveCentrePhone = async (ctx: Ctx, id: string, phoneIn: string) => { need(ctx, 'setup.manage'); const phone = phoneIn.trim() ? Phone.parse(phoneIn) : null; return db(ctx, async (tx) => { await tx.centres.update({ where: { id: z.uuid().parse(id) }, data: { phone } }); await audit(tx, ctx, 'centre.phone', 'centre', id); return { phone }; }); };
/** Numbers of many centres from a list with centre code and phone. Rows without a number are passed over; a wrong number or an unknown code is reported and changes nothing. */
export async function importCentrePhones(ctx: Ctx, filename: string, file: Uint8Array) { need(ctx, 'setup.manage');
  const raw = await readRows([{ ...COLS.find((c) => c.key === 'code')! }, { ...COLS.find((c) => c.key === 'phone')!, names: ['phone', 'mobile', 'phoneno', 'phonenumber', 'mobileno', 'mobilenumber', 'whatsapp', 'whatsappno', 'whatsappnumber', 'wa', 'wano', 'wanumber'], required: true }], filename, file);
  return db(ctx, async (tx) => { const all = await tx.centres.findMany({ select: { id: true, code: true, phone: true } }), bare = (s: string) => s.trim().toUpperCase().replace(/^0+(?=\d)/, ''), by = new Map<string, typeof all>(); for (const c of all) by.set(bare(c.code), [...(by.get(bare(c.code)) ?? []), c]);
    const bad: string[] = [], set = new Map<string, string>(); let same = 0;
    raw.forEach((r, i) => { if (!r.phone) return; const hit = by.get(bare(r.code!)) ?? [], c = hit.find((x) => x.code.toUpperCase() === r.code!.toUpperCase()) ?? (hit.length === 1 ? hit[0] : undefined), p = Phone.safeParse(r.phone); if (!c) bad.push(`Row ${i + 2}: centre ${r.code || 'without code'} is not known`); else if (!p.success) bad.push(`Row ${i + 2}, centre ${c.code}: ${r.phone} is not a 10 digit mobile number`); else if (c.phone === p.data) same++; else set.set(c.id, p.data); });
    for (const [id, phone] of set) await tx.centres.update({ where: { id }, data: { phone } }); if (set.size) await audit(tx, ctx, 'centre.phones', 'centre', null, { saved: set.size }); return { saved: set.size, same, bad }; }); }
