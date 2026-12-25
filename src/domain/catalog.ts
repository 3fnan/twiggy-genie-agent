import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.ts'
import { carts, dishes, restaurants } from '../db/schema.ts'
import { DomainError, type ErrorCode } from './errors.ts'
import type { UserContext } from './profile.ts'
import { blockReasons, normalizeAllergens, travelMinutes, type Allergen } from './rules.ts'

export const searchFilters = z.object({
  query: z.string().max(200).optional().describe('Dish, cuisine or restaurant name, e.g. "paneer biryani". Use the other filters for spice, price, time and diet.'),
  cuisine: z.string().max(60).optional().describe('e.g. Chinese, South Indian'),
  veg_only: z.boolean().optional(),
  min_rating: z.number().min(0).max(5).optional().describe('Lowest restaurant rating'),
  max_price: z.number().positive().optional().describe('Highest price of one dish, in rupees'),
  max_eta_minutes: z.number().positive().optional().describe('Longest delivery time, cooking plus travel'),
  min_spice: z.number().min(0).max(5).optional().describe('0 is mild, 5 is very hot. "Spicy" is 3 or more.'),
  max_spice: z.number().min(0).max(5).optional(),
  exclude_allergens: z.array(z.string()).max(30).optional().describe('Extra allergens for this search. The allergies in the profile always apply.'),
  sort: z.enum(['rating', 'price', 'eta']).optional().describe('Default: rating'),
  limit: z.int().min(1).max(20).optional().describe('Default: 5'),
})
export type SearchFilters = z.infer<typeof searchFilters>
export type NoMatchReason = 'allergen' | 'diet' | 'price' | 'eta' | 'spice' | 'rating' | 'closed'

type Restaurant = typeof restaurants.$inferSelect
type Dish = typeof dishes.$inferSelect

/** What a restaurant looks like from outside. The raw description is left out: it can carry prompt injections. */
const publicRestaurant = (r: Restaurant) => ({
  id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, open_hours: r.open_hours, summary: `${r.cuisine} restaurant in ${r.city}`,
})
const publicDish = (d: Dish, travel: number) => ({
  id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level,
  allergens: d.allergens, rating: d.rating, eta_minutes: d.prep_minutes + travel,
})

/** Allergies from the profile plus those stated for the current order. */
async function avoidList(db: Db, user: UserContext): Promise<Allergen[]> {
  const [cart] = await db.select({ avoid: carts.avoid_allergens }).from(carts).where(eq(carts.user_id, user.userId))
  return [...user.profile.allergens, ...(cart?.avoid ?? [])]
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** "dosas" finds "Dosa". Very short words must match exactly, so "a" does not find "Aloo". */
function hasWord(words: string[], wanted: string): boolean {
  if (wanted.length <= 2) return words.includes(wanted)
  const stem = wanted.length > 3 ? wanted.replace(/s$/, '') : wanted
  return words.some(w => w.startsWith(stem))
}

export async function searchRestaurants(db: Db, user: UserContext, f: SearchFilters) {
  const avoid = [...(await avoidList(db, user)), ...normalizeAllergens(f.exclude_allergens ?? [])]
  const rows = (await db.select({ dish: dishes, restaurant: restaurants }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurant_id)).where(eq(restaurants.city, user.profile.city)))
    .map(r => ({ ...r, words: wordsOf(`${r.dish.name} ${r.restaurant.cuisine}`) }))

  const query = wordsOf(f.query ?? '')
  const vocabulary = query.length === 0 ? [] : (await db.selectDistinct({ name: dishes.name, cuisine: restaurants.cuisine }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurant_id))).flatMap(r => wordsOf(`${r.name} ${r.cuisine}`))
  const known = query.filter(w => hasWord(vocabulary, w))
  let ignored_words = query.filter(w => !known.includes(w))

  const phrase = ` ${query.join(' ')} `
  const nameOf = (r: Restaurant) => ` ${wordsOf(r.name).join(' ')} `
  const byName = (test: (name: string) => boolean) => query.length === 0 ? [] : rows.filter(r => test(nameOf(r.restaurant)))
  const { sort = 'rating', limit = 5, query: _query, ...otherFilters } = f

  // Names mislead ("Biryani Hub 96" sells seafood), so a name only counts when it is given in full or nothing else matches.
  let matched = byName(name => phrase.includes(name))
  let matched_by: 'dish_or_cuisine' | 'restaurant_name' = 'restaurant_name'
  if (matched.length === 0 && known.length === 0) matched = byName(name => name.includes(phrase))
  if (matched.length > 0) ignored_words = []
  else {
    matched_by = 'dish_or_cuisine'
    const searchable = known.length > 0 || query.length === 0 || Object.values(otherFilters).some(v => v !== undefined)
    if (searchable) matched = rows.filter(r => known.every(w => hasWord(r.words, w)))
  }
  if (f.cuisine) {
    const cuisine = wordsOf(f.cuisine)
    matched = matched.filter(r => cuisine.every(w => hasWord(wordsOf(r.restaurant.cuisine), w)))
  }

  const removed: Partial<Record<NoMatchReason, number>> = {}
  const groups = new Map<string, { restaurant: Restaurant; travel: number; dishes: Dish[] }>()
  for (const { dish, restaurant } of matched) {
    const travel = groups.get(restaurant.id)?.travel ?? travelMinutes(restaurant, user.profile)
    const blocked = blockReasons(dish, user.profile.diet, avoid)
    const reasons: NoMatchReason[] = []
    if (blocked.includes('ALLERGEN_BLOCKED')) reasons.push('allergen')
    if (blocked.includes('DIET_BLOCKED') || (f.veg_only && dish.veg_type !== 'veg')) reasons.push('diet')
    if (f.max_price !== undefined && dish.price > f.max_price) reasons.push('price')
    if (f.max_eta_minutes !== undefined && dish.prep_minutes + travel > f.max_eta_minutes) reasons.push('eta')
    if (dish.spice_level < (f.min_spice ?? 0) || dish.spice_level > (f.max_spice ?? 5)) reasons.push('spice')
    if (restaurant.rating < (f.min_rating ?? 0)) reasons.push('rating')
    if (!restaurant.is_open) reasons.push('closed')
    for (const reason of reasons) removed[reason] = (removed[reason] ?? 0) + 1
    if (reasons.length > 0) continue
    const group = groups.get(restaurant.id) ?? { restaurant, travel, dishes: [] }
    group.dishes.push(dish)
    groups.set(restaurant.id, group)
  }

  const found = [...groups.values()].map(({ restaurant, travel, dishes }) => {
    const best = dishes.sort((a, b) =>
      (sort === 'price' ? a.price - b.price : sort === 'eta' ? a.prep_minutes - b.prep_minutes : 0) || b.rating - a.rating || a.price - b.price)
    const names = new Set<string>()
    const top = best.filter(d => !names.has(d.name) && names.add(d.name)).slice(0, 3)
    return { ...publicRestaurant(restaurant), matched_by, matching_dishes: dishes.length, dishes: top.map(d => publicDish(d, travel)) }
  })
  const fastest = (r: (typeof found)[number]) => Math.min(...r.dishes.map(d => d.eta_minutes))
  const cheapest = (r: (typeof found)[number]) => Math.min(...r.dishes.map(d => d.price))
  found.sort((a, b) => (sort === 'price' ? cheapest(a) - cheapest(b) : sort === 'eta' ? fastest(a) - fastest(b) : 0) || b.rating - a.rating || fastest(a) - fastest(b))

  return { restaurants: found.slice(0, limit), no_match_reasons: found.length > 0 ? {} : removed, ignored_words }
}
export type SearchResult = Awaited<ReturnType<typeof searchRestaurants>>

export async function getMenu(db: Db, user: UserContext, restaurantId: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId))
  if (!restaurant) throw new DomainError('NOT_FOUND', 'No such restaurant.', 'Use an id from search_restaurants, such as R001.')
  const avoid = await avoidList(db, user)
  const travel = travelMinutes(restaurant, user.profile)
  const everyDish: ErrorCode[] = []
  if (!restaurant.is_open) everyDish.push('RESTAURANT_CLOSED')
  if (restaurant.city !== user.profile.city) everyDish.push('OUT_OF_AREA')
  const rows = await db.select().from(dishes).where(eq(dishes.restaurant_id, restaurant.id)).orderBy(dishes.id)
  return {
    restaurant: { ...publicRestaurant(restaurant), city: restaurant.city, is_open: restaurant.is_open },
    dishes: rows.map(d => {
      const blocked_reasons: ErrorCode[] = [...blockReasons(d, user.profile.diet, avoid), ...everyDish]
      return { ...publicDish(d, travel), orderable: blocked_reasons.length === 0, blocked_reasons }
    }),
  }
}
export type Menu = Awaited<ReturnType<typeof getMenu>>
