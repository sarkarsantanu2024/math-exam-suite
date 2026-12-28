import { listLogins, lookups } from '@suite/core'; import { page } from '@/lib/session'; import { People } from './view';
export const metadata = { title: 'Logins' };
export default async function Page() { const { user, ctx } = await page('staff.manage'); return <People me={user.id} role={ctx.role} org={ctx.org.name} rows={await listLogins(ctx)} look={await lookups(ctx, null)} />; }
