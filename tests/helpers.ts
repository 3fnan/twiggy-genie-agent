import { createDb, type Db } from '../src/db/client.ts'
import { seed } from '../src/db/seed.ts'

/** A migrated, seeded database: in-memory unless TEST_DATABASE_URL points at a real Postgres. */
export async function testDb(): Promise<Db> {
  const db = await createDb(process.env.TEST_DATABASE_URL ?? 'memory://')
  await seed(db)
  return db
}
