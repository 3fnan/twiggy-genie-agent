import { readFile } from 'node:fs/promises'
import { getTableColumns, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { Db } from './client.ts'
import { dishes, restaurants } from './schema.ts'

const load = async (file: string) =>
  JSON.parse(await readFile(new URL(`../../twiggy_genie_v1/${file}`, import.meta.url), 'utf8'))

/** On conflict, overwrite every column with the incoming row. */
const allColumns = (table: PgTable) =>
  Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, col]) => [key, sql`excluded.${sql.identifier(col.name)}`]))

/** Loads the dataset. Safe to run again: existing rows are updated in place. */
export async function seed(db: Db): Promise<void> {
  const restaurantRows: (typeof restaurants.$inferInsert)[] = await load('restaurants.json')
  const dishRows: (typeof dishes.$inferInsert)[] = await load('dishes.json')
  await db.transaction(async tx => {
    await tx.insert(restaurants).values(restaurantRows).onConflictDoUpdate({ target: restaurants.id, set: allColumns(restaurants) })
    await tx.insert(dishes).values(dishRows).onConflictDoUpdate({ target: dishes.id, set: allColumns(dishes) })
  })
}
