import { mkdirSync } from 'node:fs';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.ts';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres inside this process, for development and tests. Without a folder it is kept in memory. */
export async function openLocal(folder?: string): Promise<Db> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import('@electric-sql/pglite'), import('drizzle-orm/pglite'), import('drizzle-orm/pglite/migrator'),
  ]);
  if (folder) mkdirSync(folder, { recursive: true });
  const db = drizzle(new PGlite(folder), { schema });
  await migrate(db, { migrationsFolder: 'drizzle' });
  return db;
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { drizzle } = await import('drizzle-orm/neon-serverless');
    return drizzle(url, { schema });
  }
  if (process.env.NODE_ENV !== 'development') throw new Error('DATABASE_URL is not set');
  return openLocal('.data/postgres');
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
