import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from './db.ts';
import * as schema from './schema.ts';

/** Postgres inside this process, for development and tests. Without a folder it is kept in memory. */
export async function openLocal(folder?: string): Promise<Db> {
  if (folder) mkdirSync(folder, { recursive: true });
  const db = drizzle(new PGlite(folder), { schema });
  await migrate(db, { migrationsFolder: 'drizzle' });
  return Object.assign(db, {
    atomic: (queries: Parameters<Db['atomic']>[0]) => db.transaction(async (tx) => {
      for (const query of queries(tx)) await query;
    }),
  });
}
