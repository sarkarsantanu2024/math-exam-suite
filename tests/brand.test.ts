import { admitCards, addStudent, certificates, contextsFor, db, enterMarks, pool, publicBrand, publicLogo, publish, saveBrand, setOrgStatus, signIn, signUp, signUpCentre, superContext, updateOrg } from '@suite/core';
import { randomInt, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { contrast, themeCss, themeOf } from '../packages/core/src/theme';
import { suggestUsername } from '../packages/core/src/username';
import { user, world } from './helpers';
function png(w: number, h: number, raw = Buffer.alloc(h * (1 + w * 4), 0)) {
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
describe('theme colours', () => {
  it('any colour gives readable text in light and dark', () => { for (const c of ['#ffff00', '#ffffff', '#000000', '#ff7a00', '#0b3d91', '#e91e63', '#7f7f7f', '#17594a']) { const t = themeOf(c); expect(contrast(t.light.brand, t.light.soft), c).toBeGreaterThanOrEqual(4.5); expect(contrast(t.light.brand, t.light.on), c).toBeGreaterThanOrEqual(4.5); expect(contrast(t.dark.brand, t.dark.soft), c).toBeGreaterThanOrEqual(4.5); expect(contrast(t.dark.brand, t.dark.on), c).toBeGreaterThanOrEqual(4.5); } });
  it('never lets anything but a colour into the page', () => { expect(themeCss('red}</style><script>')).toBe(''); expect(themeCss('#17594A')).toBe(''); expect(themeCss('#0b3d91')).toContain('--brand:#0b3d91'); });
});
describe('company logo', () => {
  it('is saved, shown to centres and the public, printed, replaced and removed', async () => {
    const w = await world('Logo'), slug = w.owner.org.slug, one = png(60, 20); await saveBrand(w.owner, { primary_color: '#0B3D91', logo: one });
    const centre = await w.member('centre_admin', { centre_id: w.c1 }), b = (await publicBrand(slug.toUpperCase()))!; expect(centre.org).toMatchObject({ primary_color: '#0b3d91', logo: b.logo }); expect(b).toEqual({ name: w.owner.org.name, slug, primary_color: '#0b3d91', logo: expect.stringMatching(/^[0-9a-f]{12}$/) }); expect(Buffer.from((await publicLogo(slug))!.data).equals(Buffer.from(one))).toBe(true);
    const me = (await contextsFor({ id: w.owner.userId, name: 'O' }))[0]!, s = await addStudent(me, w.h, { name: 'Kid', centre_id: w.c1, level_id: w.level('BASIC'), shift_id: w.s1 }); await enterMarks(me, { registration_id: s.id, marks: 50 }); await publish(me, { championship: w.h, level: null, shift: null }, true);
    for (const f of [admitCards, certificates]) expect(Buffer.from(await f(me, { championship: w.h }, null)).toString('latin1')).toContain('/Subtype /Image');
    await saveBrand(me, { primary_color: '#0b3d91' }); expect((await publicBrand(slug))!.logo).toBe(b.logo); await saveBrand(me, { primary_color: '#0b3d91', logo: png(30, 30) }); expect((await publicBrand(slug))!.logo).not.toBe(b.logo);
    await updateOrg(me, { name: 'Renamed', roll_pattern: 'G-{n:3}' }); expect(await publicBrand(slug)).toMatchObject({ name: 'Renamed', primary_color: '#0b3d91' });
    await saveBrand(me, { primary_color: '#0b3d91', logo: null }); expect((await publicBrand(slug))!.logo).toBeNull(); expect(await publicLogo(slug)).toBeNull();
  });
  it('refuses files that are not a small plain PNG', async () => { const w = await world('Bad'), ok = png(20, 20); for (const bad of [new TextEncoder().encode('<svg onload="x"/>'.padEnd(100)), ok.slice(0, -20), png(2000, 1), png(20, 20, Buffer.alloc(5_000_000)), new Uint8Array([...ok, 1, 2, 3])]) await expect(saveBrand(w.owner, { primary_color: '#0b3d91', logo: bad })).rejects.toThrow('could not be used'); await expect(saveBrand(w.owner, { primary_color: 'red' })).rejects.toThrow(); });
  it('only the organiser changes it, and only their own', async () => {
    const a = await world('Mine'), b = await world('Theirs'); await saveBrand(b.owner, { primary_color: '#0b3d91', logo: png(9, 9) }); const centre = await a.member('centre_admin', { centre_id: a.c1 }), data = png(8, 8) as Uint8Array<ArrayBuffer>;
    await expect((async () => saveBrand(centre, { primary_color: '#000000' }))()).rejects.toThrow('permission'); await expect(db(centre, (tx) => tx.organisation_logos.create({ data: { org_id: a.owner.org.id, data } }))).rejects.toThrow(); await expect(db(a.owner, (tx) => tx.organisation_logos.create({ data: { org_id: b.owner.org.id, data } }))).rejects.toThrow();
    expect((await db(a.owner, (tx) => tx.organisation_logos.deleteMany())).count).toBe(0); expect((await pool.query('select * from organisation_logos')).rowCount).toBe(0); expect(await publicLogo(b.owner.org.slug)).not.toBeNull();
  });
  it('a super admin sees it; a company on hold loses its public page', async () => { const w = await world('Boss'), u = await user('Boss'), c = new pg.Client(process.env.DATABASE_OWNER_URL); await c.connect(); await c.query('update "user" set super_admin=true where id=$1', [u.id]); await c.end(); await saveBrand(w.owner, { primary_color: '#0b3d91', logo: png(9, 9) }); expect((await superContext(u, w.owner.org.id))!.org.logo).toMatch(/^[0-9a-f]{12}$/); await setOrgStatus(u.id, w.owner.org.id, 'suspended'); expect(await publicBrand(w.owner.org.slug)).toBeNull(); expect(await publicBrand("x' or 1=1")).toBeNull(); });
});
describe('choosing a username', () => {
  const pin = { pin: '7391', confirm: '7391' }, org = (o: object) => ({ name: 'Asha Roy', company: 'Test Co', phone: `9${randomInt(1e8, 1e9)}`, area: 'Salt Lake', state: 'West Bengal', city: 'Kolkata', ...pin, ...o }), un = () => `u${randomUUID().slice(0, 8)}`, login = (id: string) => signIn(id, '7391', randomUUID(), new Headers());
  it('is suggested from the name', () => { expect(suggestUsername('Mindmantra Abacus')).toBe('mindmantraabacus'); expect(suggestUsername('24 Star Café')).toBe('starcafe'); expect(suggestUsername('অঙ্ক')).toBe(''); });
  it('an organiser signs in with the username or the phone', async () => { const f = org({ username: un() }) as any; await signUp(f, randomUUID()); await login(f.username); await login(f.phone); await expect(signUp(org({ username: f.username }), randomUUID())).rejects.toThrow('is taken. Try'); await expect(signUp({ ...f, username: un() }, randomUUID())).rejects.toThrow('phone number already'); });
  it('a centre keeps the one it chose', async () => { const username = un(); expect(await signUpCentre({ centre: 'Alpha', username, ...pin }, randomUUID())).toMatchObject({ username }); await login(username); await expect(signUpCentre({ centre: 'Alpha', username, ...pin }, randomUUID())).rejects.toThrow('is taken'); await expect(signUpCentre({ centre: 'Alpha', username: '1 bad', ...pin }, randomUUID())).rejects.toThrow('Username'); });
});
