import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { z } from 'zod';
import { AppError, audit, db, need, prisma, type Ctx } from './db';
import { isHex } from './theme';

export type Brand = { name: string; slug: string; primary_color: string; logo: string | null };
const MAX_BYTES = 512 * 1024, MAX_SIDE = 1024;

/** The browser always sends a plain 8 bit PNG. Anything else is refused, because the same bytes are shown to the public and printed in PDFs. */
function checkPng(d: Uint8Array) {
  const bad = new AppError('This picture could not be used. Try a PNG or JPG file.'), b = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
  if (b.length > MAX_BYTES) throw new AppError('The logo is too large. Use a smaller picture.');
  if (b.length < 57 || b.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || b.toString('latin1', 12, 16) !== 'IHDR') throw bad;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), depth = b[24], type = b[25], interlace = b[28];
  if (!w || !h || w > MAX_SIDE || h > MAX_SIDE || depth !== 8 || (type !== 2 && type !== 6) || interlace) throw bad;
  const parts: Buffer[] = []; let at = 8, ended = false;
  while (at + 12 <= b.length && !ended) { const n = b.readUInt32BE(at), kind = b.toString('latin1', at + 4, at + 8); if (at + 12 + n > b.length) throw bad; if (kind === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + n)); ended = kind === 'IEND'; at += 12 + n; }
  const size = h * (1 + w * (type === 6 ? 4 : 3)); let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(parts), { maxOutputLength: size }); } catch { throw bad; }
  if (!ended || at !== b.length || raw.length !== size) throw bad;
}

/** logo: a PNG to use, null to remove the current one, undefined to leave it as it is. */
export async function saveBrand(ctx: Ctx, input: { primary_color: string; logo?: Uint8Array | null }) {
  need(ctx, 'org.manage'); const primary_color = z.string().refine(isHex, 'Choose a colour').parse(input.primary_color).toLowerCase(), { logo } = input;
  if (logo) checkPng(logo);
  const version = logo ? createHash('sha256').update(logo).digest('hex').slice(0, 12) : null, org_id = ctx.org.id;
  await db(ctx, async (tx) => {
    if (logo) { const data = new Uint8Array(logo); await tx.organisation_logos.upsert({ where: { org_id }, create: { org_id, data }, update: { data } }); }
    if (logo === null) await tx.organisation_logos.deleteMany({ where: { org_id } });
    await tx.organisations.update({ where: { id: org_id }, data: { primary_color, ...(logo === undefined ? {} : { logo: version }) } });
    await audit(tx, ctx, 'organisation.brand', 'organisation', org_id, { primary_color, ...(logo === undefined ? {} : { logo: version ?? 'removed' }) });
  });
}
/** The logo for printing, or null. */
export const orgLogo = async (ctx: Ctx) => { if (!ctx.org.logo) return null; const l = await db(ctx, (tx) => tx.organisation_logos.findUnique({ where: { org_id: ctx.org.id } })); return l ? Buffer.from(l.data) : null; };

// ---- public, no login ----
const slugOk = (s: string | null | undefined): s is string => !!s && s.length <= 60 && /^[a-z0-9-]+$/.test(s);
export async function publicBrand(slugIn: string | null | undefined): Promise<Brand | null> { const slug = slugIn?.trim().toLowerCase(); return slugOk(slug) ? (await prisma.$queryRaw<Brand[]>`select name, slug, primary_color, logo from public_brand(${slug})`)[0] ?? null : null; }
export async function publicLogo(slug: string) { return slugOk(slug) ? (await prisma.$queryRaw<{ logo: string; data: Uint8Array }[]>`select logo, data from public_logo(${slug})`)[0] ?? null : null; }
