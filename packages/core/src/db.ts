import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { Prisma, PrismaClient } from './generated/client';
import { can, type Action, type Role } from './permissions';

export type Org = { id: string; name: string; slug: string; primary_color: string; roll_pattern: string; logo: string | null };
export type Ctx = { userId: string; userName: string; role: Role; zoneId: string | null; centreId: string | null; shiftIds: string[]; org: Org; super?: boolean; /** demo data: on = shown beside the real data, only = nothing else (practice examiner), empty = hidden */ demo?: 'on' | 'only' };
export type Tx = Prisma.TransactionClient;
export { Prisma };

/** A message that is safe to show to the user. */
export class AppError extends Error { constructor(message: string, public status = 422) { super(message); } }

const g = globalThis as unknown as { __pool?: pg.Pool; __prisma?: PrismaClient; __made?: unknown };
export const pool = (g.__pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL ?? 10) }));
if (g.__made !== PrismaClient) { g.__prisma = undefined; g.__made = PrismaClient; } // the fields changed while the dev server was running: an old client would refuse the new ones
export const prisma = (g.__prisma ??= new PrismaClient({ adapter: new PrismaPg(pool as any) }));

/** All tenant data goes through here: one transaction, pinned to the caller's organisation, role and scope. */
export function db<T>(ctx: Ctx, fn: (tx: Tx) => Promise<T>, timeout = 20_000): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`select set_config('app.org_id', ${ctx.org.id}, true), set_config('app.user_id', ${ctx.userId}, true), set_config('app.role', ${ctx.role}, true),
      set_config('app.zone_id', ${ctx.zoneId ?? ''}, true), set_config('app.centre_id', ${ctx.centreId ?? ''}, true), set_config('app.shift_ids', ${`{${ctx.shiftIds.join(',')}}`}, true), set_config('app.demo', ${ctx.demo ?? ''}, true)`;
    return fn(tx);
  }, { timeout, maxWait: 10_000 });
}
/** Signed in but no organisation chosen yet. */
export function dbUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => { await tx.$executeRaw`select set_config('app.user_id', ${userId}, true)`; return fn(tx); });
}
export function need(ctx: Ctx, action: Action) { if (!can(ctx.role, action)) throw new AppError('You do not have permission to do this.', 403); }
export const audit = (tx: Tx, ctx: Ctx, action: string, entity: string, entity_id: string | null, data?: Prisma.InputJsonValue) =>
  tx.audit_logs.create({ data: { org_id: ctx.org.id, actor_id: ctx.userId, actor_name: ctx.userName, action, entity, entity_id, data } }).then(() => {});
export async function rateLimit(key: string, max: number, seconds: number) {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`select hit_rate_limit(${key}, ${max}::int, ${seconds}::int) as ok`;
  if (!r[0]!.ok) throw new AppError('Too many attempts. Please wait a few minutes and try again.', 429);
}
