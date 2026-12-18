import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema.js';

/** Driver-agnostic Drizzle database (node-postgres in prod, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: Db;
  /** Run a migrations folder. `table` keeps each module's history separate. */
  migrate(folder: string, table: string): Promise<void>;
  close(): Promise<void>;
  ping(): Promise<void>;
  /** Present only for real Postgres (pg-boss needs it). */
  pool?: pg.Pool;
}

export function connectPostgres(url: string): DbHandle {
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  const db = drizzlePg(pool, { schema });
  return {
    db: db as unknown as Db,
    pool,
    migrate: (folder, table) => migratePg(db, { migrationsFolder: folder, migrationsTable: table, migrationsSchema: 'public' }),
    close: () => pool.end(),
    ping: async () => { await pool.query('select 1'); },
  };
}

export async function connectPglite(): Promise<DbHandle> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  const client = new PGlite();
  const db = drizzle(client, { schema });
  return {
    db: db as unknown as Db,
    migrate: (folder, table) => migrate(db, { migrationsFolder: folder, migrationsTable: table, migrationsSchema: 'public' }),
    close: () => client.close(),
    ping: async () => { await client.query('select 1'); },
  };
}

/** Retry while Postgres is still starting. */
export async function waitForDb(h: DbHandle, tries = 30): Promise<void> {
  for (let i = 0; ; i++) {
    try { await h.ping(); return; } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
