import { listCentres, lookups } from '@suite/core'; import { readFilters, type SP } from '@/lib/filters'; import { page } from '@/lib/session'; import { Centres } from './view';
export const metadata = { title: 'Centres' };
export default async function Page({ searchParams }: SP) { const { ctx, champ } = await page('setup.manage'), sp = await searchParams, f = readFilters(sp, champ?.id ?? ''); return <Centres rows={await listCentres(ctx, { ...f, status: sp.status === 'pending' ? 'pending' : undefined, championship: champ?.id })} look={await lookups(ctx, null)} joinCode={ctx.org.slug} />; }
