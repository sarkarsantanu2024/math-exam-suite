import { mountMathScan } from '@suite/mathscan-portal';
import { after } from 'next/server';
import { moduleOn } from '@/lib/modules';
import { getCtx } from '@/lib/session';
export const maxDuration = 300;
const handler = (req: Request) => (moduleOn('mathscan') ? mountMathScan(() => getCtx(), (work) => after(work)).handle(req) : new Response('Not found', { status: 404 }));
export { handler as DELETE, handler as GET, handler as POST, handler as PUT };
