import { sendMail } from './auth';
import { db, type Ctx, type Tx } from './db';
import type { Role } from './permissions';

export type Notice = { to: Role[]; /** limits centre and zone people to these centres */ centres?: string[] | null; kind: string; title: string; body: string; href?: string; /** unread notices with one key merge */ key?: string; email?: boolean };
/** Never blocks or fails the action that caused it. The person who did it is not notified. */
export async function notify(tx: Tx, ctx: Ctx, n: Notice) {
  const people = await tx.$queryRaw<{ email: string }[]>`select email from notify_people(${n.to}::text[], ${n.centres ?? null}::uuid[], ${n.kind}, ${n.title}, ${n.body}, ${n.href ?? null}, ${n.key ?? `${n.kind}:${n.title}`})`;
  if (n.email) void Promise.allSettled(people.map((p) => sendMail({ to: p.email, subject: `${n.title} (${ctx.org.name})`, text: `${n.body}\n\n${n.href ? process.env.APP_URL + n.href : ''}` })));
}
export const ADMINS: Role[] = ['owner', 'admin'];
export const myNotices = (ctx: Ctx) => db(ctx, (tx) => tx.notifications.findMany({ orderBy: { created_at: 'desc' }, take: 60 }));
export const unreadCount = (ctx: Ctx) => db(ctx, (tx) => tx.notifications.count({ where: { read_at: null } }));
export const markRead = (ctx: Ctx, id: string | null) => db(ctx, (tx) => tx.notifications.updateMany({ where: { read_at: null, ...(id ? { id } : {}) }, data: { read_at: new Date() } })).then(() => {});
