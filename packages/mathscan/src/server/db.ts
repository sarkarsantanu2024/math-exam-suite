import pg from 'pg';

pg.types.setTypeParser(1700, Number); // numeric(8,2) is exact in a double
export type Tx = { q: <T = any>(sql: string, args?: unknown[]) => Promise<T[]>; one: <T = any>(sql: string, args?: unknown[]) => Promise<T | undefined> };

/** Every query runs inside a transaction pinned to one tenant; row policies do the rest. */
export function database(pool: pg.Pool) {
  return async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, scope = ''): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('mathscan.tenant_id', $1, true), set_config('mathscan.scope', $2, true)`, [tenantId, scope]);
      const q = async (sql: string, args: unknown[] = []) => (await c.query(sql, args)).rows as any[];
      const out = await fn({ q, one: async (s, a) => (await q(s, a))[0] });
      await c.query('commit');
      return out;
    } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  };
}
