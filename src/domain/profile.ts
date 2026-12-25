import { avg, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.ts'
import { carts, profiles, restaurants, users } from '../db/schema.ts'
import { DomainError } from './errors.ts'
import { DIETS, distanceKm, normalizeAllergens } from './rules.ts'

export type Profile = typeof profiles.$inferSelect
export type UserContext = { userId: string; profile: Profile }

export const profileInput = z.object({
  city: z.string(),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.string()).max(30).default([]),
  budget: z.int().min(1).max(100_000).default(500),
})
export const profilePatch = z.object({
  ...profileInput.shape,
  allergens: z.array(z.string()).max(30),
  budget: z.int().min(1).max(100_000),
}).partial()

const MAX_KM_FROM_CENTRE = 30

/** The official spelling of a city and its centre: the average position of its restaurants. */
async function findCity(db: Db, name: string) {
  const cities = await db.select({ city: restaurants.city, lat: avg(restaurants.lat).mapWith(Number), lng: avg(restaurants.lng).mapWith(Number) })
    .from(restaurants).groupBy(restaurants.city).orderBy(restaurants.city)
  const found = cities.find(c => c.city.toLowerCase() === name.trim().toLowerCase())
  if (!found) throw new DomainError('INVALID_INPUT', 'We do not deliver in that city.', `Cities: ${cities.map(c => c.city).join(', ')}`)
  return found
}

async function resolveAddress(db: Db, input: { city: string; address?: string; lat?: number; lng?: number }) {
  const centre = await findCity(db, input.city)
  if ((input.lat === undefined) !== (input.lng === undefined)) throw new DomainError('INVALID_INPUT', 'Send both lat and lng, or neither.')
  const at = input.lat === undefined ? centre : { lat: input.lat, lng: input.lng! }
  if (distanceKm(centre, at) > MAX_KM_FROM_CENTRE) throw new DomainError('INVALID_INPUT', `That location is more than ${MAX_KM_FROM_CENTRE} km from the centre of ${centre.city}.`)
  return { city: centre.city, lat: at.lat, lng: at.lng, address: input.address ?? `${centre.city} city centre` }
}

/** Creates the user with a profile and an empty cart, so both always exist. */
export async function createUser(db: Db, input: z.infer<typeof profileInput>, account?: { email: string; password_hash: string }): Promise<string> {
  const profile = { ...(await resolveAddress(db, input)), diet: input.diet, allergens: normalizeAllergens(input.allergens), budget: input.budget }
  return db.transaction(async tx => {
    const [user] = await tx.insert(users).values(account ?? {}).onConflictDoNothing({ target: users.email }).returning()
    if (!user) throw new DomainError('INVALID_INPUT', 'That email already has an account. Log in instead.')
    await tx.insert(profiles).values({ user_id: user.id, ...profile })
    await tx.insert(carts).values({ user_id: user.id })
    return user.id
  })
}

export async function updateProfile(db: Db, user: UserContext, patch: z.infer<typeof profilePatch>): Promise<Profile> {
  const { city, address, lat, lng, allergens, ...rest } = patch
  const moves = city !== undefined || lat !== undefined || lng !== undefined
  const where = moves
    ? await resolveAddress(db, { city: city ?? user.profile.city, address: address ?? (city === undefined ? user.profile.address : undefined), lat, lng })
    : address === undefined ? {} : { address }
  const changes = { ...rest, ...where, ...(allergens && { allergens: normalizeAllergens(allergens) }) }
  if (Object.keys(changes).length === 0) return user.profile
  return db.transaction(async tx => {
    // A new version makes every open confirmation stale. Cart first: the same lock order as placing an order.
    await tx.update(carts).set({ version: sql`${carts.version} + 1` }).where(eq(carts.user_id, user.userId))
    const [profile] = await tx.update(profiles).set(changes).where(eq(profiles.user_id, user.userId)).returning()
    return profile!
  })
}
