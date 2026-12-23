import { neon, Pool } from '@neondatabase/serverless';
import { drizzle as overHttp } from 'drizzle-orm/neon-http';
import { drizzle as overSocket } from 'drizzle-orm/neon-serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.ts';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Neon, for Cloudflare Workers, where one request may not use a connection another opened. Queries are
 * single HTTP requests. A transaction opens a connection of its own and closes it.
 */
export function openNeon(url: string): Db {
  const db = overHttp(neon(url), { schema }) as unknown as Db;
  db.transaction = async (run, config) => {
    const pool = new Pool({ connectionString: url, max: 1 });
    try {
      return await (overSocket(pool, { schema }) as unknown as Db).transaction(run, config);
    } finally {
      await pool.end();
    }
  };
  return db;
}

async function open(): Promise<Db> {
  if (process.env.DATABASE_URL) return openNeon(process.env.DATABASE_URL);
  // Written this way so that a production build leaves the local database out.
  if (process.env.NODE_ENV === 'development') {
    const { openLocal } = await import('./local-db.ts');
    return openLocal('.data/postgres');
  }
  throw new Error('DATABASE_URL is not set');
}

// Kept on `globalThis` because `next dev` reloads modules, and the folder must not be opened twice.
const store = globalThis as { cambioDb?: Promise<Db> };
export function getDb(): Promise<Db> {
  store.cambioDb ??= open().catch((error: unknown) => {
    delete store.cambioDb;
    throw error;
  });
  return store.cambioDb;
}
