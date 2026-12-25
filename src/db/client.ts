import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator'
import * as schema from './schema.ts'

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))

/** Opens the database and applies migrations. A postgres:// URL uses a server; anything else is a PGlite folder. */
export async function createDb(url: string): Promise<Db> {
  if (/^postgres(ql)?:/.test(url)) {
    const db = drizzlePg(url, { schema })
    // Hosted databases drop idle connections. Without a listener that would crash the server; the pool just opens a new one.
    db.$client.on('error', err => console.error('Idle database connection lost:', err.message))
    // shortcut: no lock around migrations, add one before running several instances
    await migratePg(db, { migrationsFolder })
    return db
  }
  const db = drizzleLite(new PGlite(url), { schema })
  await migrateLite(db, { migrationsFolder })
  return db
}
