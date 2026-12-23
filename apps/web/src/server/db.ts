import { neon } from '@neondatabase/serverless';
import type { BatchItem } from 'drizzle-orm/batch';
import { drizzle } from 'drizzle-orm/neon-http';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.ts';

type Tables = PgDatabase<PgQueryResultHKT, typeof schema>;
type Batch = [BatchItem<'pg'>, ...BatchItem<'pg'>[]];
export type Db = Tables & {
  /** Runs every query, or none if one fails. They cannot use each other's results. */
  atomic: (queries: (db: Tables) => Batch) => Promise<void>;
};

/**
 * Neon, one HTTP request per query or batch. On Cloudflare Workers a connection cannot outlive the request that
 * opened it, so there is nothing to gain from holding one.
 */
export function openNeon(url: string): Db {
  const db = drizzle(neon(url), { schema });
  return Object.assign(db as unknown as Tables, {
    atomic: async (queries: (db: Tables) => Batch) => {
      await db.batch(queries(db as unknown as Tables));
    },
  });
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
