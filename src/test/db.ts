import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '@/db/schema';
import type { Db } from '@/db/types';

export async function createTestDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: './drizzle' });
  return db;
}

/** La misma base, apuntando en orden las consultas que recibe. */
export function recordQueries(db: Db): { db: Db; queries: string[] } {
  const queries: string[] = [];
  const { $client } = db as unknown as { $client: PGlite };
  return { db: drizzle($client, { schema, logger: { logQuery: (query) => { queries.push(query); } } }), queries };
}
