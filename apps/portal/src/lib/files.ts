import 'server-only'; import { AppError, type Ctx } from '@suite/core'; import { getCtx } from './session';
const MIME = { pdf: 'application/pdf', csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', json: 'application/json; charset=utf-8' };
export type Format = keyof typeof MIME; export const isFormat = (f: string | null): f is Format => !!f && Object.hasOwn(MIME, f);
const stream = (d: Uint8Array | string) => typeof d === 'string' || d.length < 1e6 ? d : new ReadableStream({ start(c) { for (let i = 0; i < d.length; i += 65536) c.enqueue(d.subarray(i, i + 65536)); c.close(); } });
export const send = (data: Uint8Array | string, name: string, f: Format) => new Response(stream(data) as BodyInit, { headers: { 'content-type': MIME[f], 'content-disposition': `${f === 'pdf' ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w.-]+/g, '-')}.${f}"`, 'cache-control': 'private, no-store' } });
/** Runs a download for the signed-in person; problems come back as a short readable page. */
export async function serve(fn: (ctx: Ctx) => Promise<Response>) {
  const text = (m: string, status: number) => new Response(m, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  try { const ctx = await getCtx(); return ctx ? await fn(ctx) : text('Please sign in again.', 401); } catch (e) { if (e instanceof AppError) return text(e.message, e.status); console.error(e); return text('Something went wrong. Please try again.', 500); }
}
export async function champOf(ctx: Ctx) { const { getChampionships } = await import('./session'), { cookies } = await import('next/headers'), all = await getChampionships(), id = (await cookies()).get('champ')?.value, c = all.find((x) => x.id === id) ?? all.find((x) => x.status === 'active') ?? all[0]; if (!c) throw new AppError('No championship yet.'); return c; }
