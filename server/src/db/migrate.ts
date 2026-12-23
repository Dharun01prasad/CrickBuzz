import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './pool.js';

function migrationsDir(): string {
  // src/db/migrate.ts in dev, dist/index.js in prod: both resolve ../migrations relative to the package.
  const here = dirname(fileURLToPath(import.meta.url));
  return process.env.MIGRATIONS_DIR ?? (here.endsWith('dist') ? join(here, '..', 'migrations') : join(here, '..', '..', 'migrations'));
}

export async function migrate(db: Db): Promise<void> {
  const client = await db.connect();
  try {
    // Serialise concurrent boots of several instances.
    await client.query('SELECT pg_advisory_lock(7310001)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(migrationsDir())).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(join(migrationsDir(), f), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(7310001)').catch(() => {});
    client.release();
  }
}
