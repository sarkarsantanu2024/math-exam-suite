import type { Filters } from '@suite/core';
const id = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
export const readFilters = (sp: Record<string, string | string[] | undefined>, championship: string): Filters => ({ championship, zone: id(sp.zone), shift: id(sp.shift), level: id(sp.level), centre: id(sp.centre), status: sp.status === 'pending' || sp.status === 'approved' ? sp.status : undefined, position: typeof sp.position === 'string' && /^(none|[1-9]\d?)$/.test(sp.position) ? sp.position : undefined, q: typeof sp.q === 'string' ? sp.q.trim().slice(0, 60) || undefined : undefined });
export type SP = { searchParams: Promise<Record<string, string | string[] | undefined>> };
export const pageNo = (sp: Record<string, unknown>) => Math.max(1, Math.floor(Number(sp.page)) || 1);
