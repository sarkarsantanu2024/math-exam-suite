import { myNotices } from '@suite/core'; import { page } from '@/lib/session'; import { Notices } from './view';
export const metadata = { title: 'Notifications' };
export default async function Page() { const { ctx } = await page(); return <Notices rows={(await myNotices(ctx)).map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, href: n.href, count: n.count, fresh: !n.read_at, when: n.created_at.toISOString() }))} />; }
