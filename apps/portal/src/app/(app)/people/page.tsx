import { logoUrl } from '@/ui/theme'; import { listLogins, lookups } from '@suite/core'; import { page } from '@/lib/session'; import { People } from './view';
export const metadata = { title: 'Centre credentials' };
export default async function Page() { const { user, ctx } = await page('users.manage'); return <People me={user.id} role={ctx.role} demo={ctx.demo === 'on'} org={ctx.org.name} logo={logoUrl(ctx.org)} rows={await listLogins(ctx)} look={await lookups(ctx, null)} />; }
