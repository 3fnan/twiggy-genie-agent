import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { createDb, type Db } from '../src/db/client.ts'
import { seed } from '../src/db/seed.ts'
import { profiles } from '../src/db/schema.ts'
import { createUser, profileInput, type UserContext } from '../src/domain/profile.ts'

/** A migrated, seeded database: in-memory unless TEST_DATABASE_URL points at a real Postgres. */
export async function testDb(): Promise<Db> {
  const db = await createDb(process.env.TEST_DATABASE_URL ?? 'memory://')
  await seed(db)
  return db
}

/** Creates a user the way the app does. Defaults: eats everything, no allergies, Pune. */
export async function makeUser(db: Db, input: Partial<z.input<typeof profileInput>> = {}): Promise<UserContext> {
  const userId = await createUser(db, profileInput.parse({ city: 'Pune', diet: 'nonveg', ...input }))
  return reload(db, { userId })
}

export async function reload(db: Db, { userId }: { userId: string }): Promise<UserContext> {
  const [profile] = await db.select().from(profiles).where(eq(profiles.user_id, userId))
  return { userId, profile: profile! }
}
