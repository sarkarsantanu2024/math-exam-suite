import { showUsername } from '@suite/core/username'; import { contextsFor, db, isCentre, oneCentre, unreadCount } from '@suite/core';
import { modulesFor } from '@/lib/modules'; import { page } from '@/lib/session'; import { logoUrl, Theme } from '@/ui/theme'; import { Shell } from '@/ui/shell';
export default async function Layout({ children }: { children: React.ReactNode }) {
  const { user, ctx, champ, championships } = await page();
  const centre = ctx.centreId ? await db(ctx, (tx) => tx.centres.findUnique({ where: { id: ctx.centreId! }, select: { name: true } })) : null;
  return <><Theme color={ctx.org.primary_color} /><Shell slug={ctx.org.slug} logo={logoUrl(ctx.org)} place={centre?.name ?? null} role={ctx.role} org={ctx.org.name} orgId={ctx.org.id} user={user.name} login={showUsername(user.username, ctx.role) ?? user.phone} superAdmin={!!ctx.super} demo={ctx.role === 'owner' ? ctx.demo === 'on' : null} orgs={user.super ? [] : (await contextsFor(user)).map((c) => ({ id: c.org.id, name: c.org.name }))} champs={championships.map((c) => ({ id: c.id, name: `${c.name} ${c.year}` }))} champ={champ?.id ?? null} unread={ctx.super ? 0 : await unreadCount(ctx)} single={!isCentre(ctx.role) && ctx.role === 'owner' && await oneCentre(ctx)} modules={modulesFor(ctx.role)}>{children}</Shell></>;
}
