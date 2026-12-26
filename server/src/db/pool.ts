import pg from 'pg';

// BIGINT (seq) fits in a JS number for any realistic match length.
pg.types.setTypeParser(20, (v) => Number(v));

export type Db = pg.Pool;

export function createPool(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX) || 20, idleTimeoutMillis: 30_000 });
  pool.on('error', (err) => console.error('[pg] idle client error', err.message));
  return pool;
}
