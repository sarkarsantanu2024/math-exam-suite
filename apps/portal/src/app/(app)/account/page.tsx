import { ROLES } from '@suite/core/permissions'; import { page } from '@/lib/session'; import { Account } from './view';
export const metadata = { title: 'My account' };
export default async function Page() { const { user, ctx } = await page(); return <Account name={user.name} login={user.username ?? user.phone ?? ''} email={user.email ?? ''} role={ctx.super ? 'Super admin' : ROLES[ctx.role]} superAdmin={user.super} />; }
