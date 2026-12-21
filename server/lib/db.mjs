import pg from 'pg';
import { readSecret } from './secret.mjs';

export { readSecret };

// Dates come back as 'YYYY-MM-DD' strings: a posting date has no time zone.
pg.types.setTypeParser(1082, (v) => v);


export function createDb(env = process.env, overrides = {}) {
  const pool = new pg.Pool({
    host: env.DB_HOST || 'db',
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME || 'waypoint',
    user: env.DB_USER,
    password: env.DB_PASSWORD || readSecret(env.DB_PASSWORD_FILE),
    max: 6,
    ...overrides,
  });
  pool.on('error', (e) => console.error('database connection lost:', e.message));
  const wrap = (c) => ({
    q: async (text, params) => (await c.query(text, params)).rows,
    one: async (text, params) => (await c.query(text, params)).rows[0] || null,
    run: async (text, params) => (await c.query(text, params)).rowCount,
  });
  return {
    ...wrap(pool),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const out = await fn(wrap(c));
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    end: () => pool.end(),
  };
}
