import { studentPhoto } from '@suite/core'; import { serve } from '@/lib/files';
/** Only for people who may see the student. The address carries the version, so a new photo is a new address. */
export const GET = (_: Request, { params }: { params: Promise<{ id: string }> }) => serve(async (ctx) => { const { id } = await params, d = /^[0-9a-f-]{36}$/.test(id) ? await studentPhoto(ctx, id) : null; return d ? new Response(new Uint8Array(d), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600' } }) : new Response('Not found', { status: 404 }); });
