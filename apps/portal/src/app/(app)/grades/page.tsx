import { gradeSets, lookups } from '@suite/core'; import { page } from '@/lib/session'; import { NoChampionship } from '@/ui/nochamp'; import { Grades } from './view';
export const metadata = { title: 'Grade tables' };
export default async function Page() { const { ctx, champ } = await page('reports.view'); if (!champ) return <NoChampionship role={ctx.role} />; return <Grades role={ctx.role} championship={champ.id} rule={champ.ranking_rule as any} look={await lookups(ctx, champ.id)} sets={await gradeSets(ctx, champ.id)} />; }
