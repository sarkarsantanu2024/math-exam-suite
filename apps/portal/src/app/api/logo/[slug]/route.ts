import { publicLogo } from '@suite/core';
/** Public, because the sign-in page shows it. The address carries the version, so a new logo is a new address. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const l = await publicLogo((await params).slug); if (!l) return new Response('Not found', { status: 404 });
  const current = new URL(req.url).searchParams.get('v') === l.logo;
  return new Response(new Uint8Array(l.data), { headers: { 'content-type': 'image/png', 'cache-control': current ? 'public, max-age=31536000, immutable' : 'no-store' } });
}
