import { eq } from 'drizzle-orm'
import { dishes, restaurants } from '../src/db/schema.ts'
import { seed } from '../src/db/seed.ts'
import { testDb } from './helpers.ts'

test('seed is complete, repeatable and repairs changed rows', async () => {
  const db = await testDb()
  await db.update(dishes).set({ price: 1 }).where(eq(dishes.id, 'D0001'))
  await seed(db)
  expect(await db.$count(restaurants)).toBe(120)
  expect(await db.$count(dishes)).toBe(3000)
  expect(await db.$count(restaurants, eq(restaurants.is_open, false))).toBe(9)
  expect((await db.select().from(dishes).where(eq(dishes.id, 'D0001')))[0]!.price).toBe(343)
})
