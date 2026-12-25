import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.ts'
import { cartItems, carts, dishes, profiles, restaurants } from '../db/schema.ts'
import { DomainError } from './errors.ts'
import type { Profile, UserContext } from './profile.ts'
import { blockReasons, normalizeAllergens, travelMinutes } from './rules.ts'

export const MAX_QUANTITY = 50

export const addToCartInput = z.object({
  dish_id: z.string().max(40).describe('Dish id from search_restaurants or get_menu, such as D0001'),
  quantity: z.int().min(0).max(MAX_QUANTITY).optional().describe('Default: 1. Use 0 with mode "set" to remove the dish.'),
  mode: z.enum(['add', 'set']).optional().describe('"add" (default) adds to what is in the cart. "set" makes this the new quantity.'),
  replace_cart: z.boolean().optional().describe('A cart holds one restaurant. True drops the dishes of another restaurant first. Ask the user before using it.'),
  avoid_allergens: z.array(z.string()).max(30).optional().describe('Allergies the user mentioned for this order, on top of the profile. They stay until an order is placed.'),
  max_total: z.number().positive().nullable().optional().describe('The most the user said the whole order may cost, in rupees. null removes the limit.'),
  max_eta_minutes: z.number().positive().nullable().optional().describe('The longest delivery time the user said. null removes the limit.'),
})
export type AddToCart = z.infer<typeof addToCartInput>
export type Limits = Pick<AddToCart, 'avoid_allergens' | 'max_total' | 'max_eta_minutes'>

/** Locks the cart row, so changes, previews and orders of one user run one after the other. */
export async function lockCart(tx: Db, userId: string) {
  const [cart] = await tx.select().from(carts).where(eq(carts.user_id, userId)).for('update')
  return cart!
}

type Cart = typeof carts.$inferSelect

/** Reads everything the rules need. The profile is read again: the caller's copy may be older than the lock. */
export async function loadCart(tx: Db, cart: Cart) {
  const [profile] = await tx.select().from(profiles).where(eq(profiles.user_id, cart.user_id))
  const lines = await tx.select({ quantity: cartItems.quantity, dish: dishes, restaurant: restaurants }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dish_id)).innerJoin(restaurants, eq(restaurants.id, dishes.restaurant_id))
    .where(eq(cartItems.cart_id, cart.id)).orderBy(dishes.id)
  return describeCart(cart, profile!, lines)
}

function describeCart(cart: Cart, profile: Profile, lines: { quantity: number; dish: typeof dishes.$inferSelect; restaurant: typeof restaurants.$inferSelect }[]) {
  const restaurant = lines[0]?.restaurant
  const total = lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0)
  const eta = restaurant ? Math.max(...lines.map(l => l.dish.prep_minutes)) + travelMinutes(restaurant, profile) : null

  // Every ordering rule is here. Adding, previewing and placing all go through this list.
  const problems: DomainError[] = []
  const avoid = [...profile.allergens, ...cart.avoid_allergens]
  for (const { dish } of lines) {
    for (const code of blockReasons(dish, profile.diet, avoid)) {
      problems.push(code === 'ALLERGEN_BLOCKED'
        ? new DomainError(code, `${dish.name} (${dish.id}) contains ${dish.allergens.filter(a => avoid.includes(a)).join(', ')}, which this user must avoid.`, 'Choose another dish. This rule cannot be overridden.')
        : new DomainError(code, `${dish.name} (${dish.id}) does not fit the user's ${profile.diet} diet.`, 'Choose another dish. This rule cannot be overridden.'))
    }
  }
  if (restaurant && !restaurant.is_open) problems.push(new DomainError('RESTAURANT_CLOSED', `${restaurant.name} is closed.`, 'Choose another restaurant.'))
  if (restaurant && restaurant.city !== profile.city) problems.push(new DomainError('OUT_OF_AREA', `${restaurant.name} is in ${restaurant.city} and does not deliver to ${profile.city}.`))
  if (cart.max_total !== null && total > cart.max_total) problems.push(new DomainError('LIMIT_EXCEEDED', `The total would be ₹${total}, above the user's limit of ₹${cart.max_total}.`, 'Choose something cheaper, or ask the user to change the limit.'))
  if (cart.max_eta_minutes !== null && eta !== null && eta > cart.max_eta_minutes) problems.push(new DomainError('LIMIT_EXCEEDED', `Delivery would take ${eta} minutes, above the user's limit of ${cart.max_eta_minutes}.`, 'Choose something faster, or ask the user to change the limit.'))

  const view = {
    restaurant: restaurant ? { id: restaurant.id, name: restaurant.name } : null,
    items: lines.map(({ dish, quantity }) => ({
      dish_id: dish.id, name: dish.name, quantity, price: dish.price, line_total: dish.price * quantity,
      veg_type: dish.veg_type, spice_level: dish.spice_level, allergens: dish.allergens,
    })),
    total,
    eta_minutes: eta,
    limits: { avoid_allergens: cart.avoid_allergens, max_total: cart.max_total, max_eta_minutes: cart.max_eta_minutes },
    problems: problems.map(p => ({ code: p.code, message: p.message })),
  }
  return { view, problems, profile }
}
export type CartView = ReturnType<typeof describeCart>['view']

/** Saves limits the user stated. Allergies only add up; price and time are replaced, or removed with null. */
export async function saveLimits(db: Db, userId: string, limits: Limits): Promise<void> {
  const avoid = normalizeAllergens(limits.avoid_allergens ?? [])
  if (avoid.length === 0 && limits.max_total === undefined && limits.max_eta_minutes === undefined) return
  await db.transaction(async tx => {
    const cart = await lockCart(tx, userId)
    const next = {
      avoid_allergens: [...new Set([...cart.avoid_allergens, ...avoid])],
      max_total: limits.max_total === undefined ? cart.max_total : limits.max_total && Math.floor(limits.max_total),
      max_eta_minutes: limits.max_eta_minutes === undefined ? cart.max_eta_minutes : limits.max_eta_minutes && Math.floor(limits.max_eta_minutes),
    }
    // Repeating a known limit must not make an open confirmation stale.
    const same = next.avoid_allergens.length === cart.avoid_allergens.length && next.max_total === cart.max_total && next.max_eta_minutes === cart.max_eta_minutes
    if (!same) await tx.update(carts).set({ ...next, version: cart.version + 1 }).where(eq(carts.id, cart.id))
  })
}

export async function addToCart(db: Db, user: UserContext, args: AddToCart): Promise<CartView> {
  const { dish_id, quantity = 1, mode = 'add', replace_cart = false, ...limits } = args
  const badQuantity = () => new DomainError('INVALID_INPUT', `Quantity must be a whole number from 1 to ${MAX_QUANTITY} per dish.`, 'To remove a dish, use mode "set" with quantity 0.')
  if (!Number.isInteger(quantity) || quantity < (mode === 'set' ? 0 : 1) || quantity > MAX_QUANTITY) throw badQuantity()

  // Saved on their own, so a stated allergy is remembered even when this dish is refused.
  await saveLimits(db, user.userId, limits)

  return db.transaction(async tx => {
    const cart = await lockCart(tx, user.userId)
    const [dish] = await tx.select().from(dishes).where(eq(dishes.id, dish_id))
    if (!dish) throw new DomainError('NOT_FOUND', 'No such dish.', 'Use a dish id from search_restaurants or get_menu, such as D0001.')

    let items = await tx.select({ dish_id: cartItems.dish_id, quantity: cartItems.quantity, restaurant_id: dishes.restaurant_id }).from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dish_id)).where(eq(cartItems.cart_id, cart.id))
    if (quantity > 0 && items.some(i => i.restaurant_id !== dish.restaurant_id)) {
      if (!replace_cart) throw new DomainError('DIFFERENT_RESTAURANT', 'The cart already holds dishes from another restaurant.', 'Ask the user, then send replace_cart: true to drop them.')
      await tx.delete(cartItems).where(eq(cartItems.cart_id, cart.id))
      items = []
    }

    const before = items.find(i => i.dish_id === dish.id)?.quantity ?? 0
    const after = mode === 'set' ? quantity : before + quantity
    if (after > MAX_QUANTITY) throw badQuantity()
    if (after === 0) await tx.delete(cartItems).where(and(eq(cartItems.cart_id, cart.id), eq(cartItems.dish_id, dish.id)))
    else await tx.insert(cartItems).values({ cart_id: cart.id, dish_id: dish.id, quantity: after })
      .onConflictDoUpdate({ target: [cartItems.cart_id, cartItems.dish_id], set: { quantity: after } })
    await tx.update(carts).set({ version: sql`${carts.version} + 1` }).where(eq(carts.id, cart.id))

    const { view, problems } = await loadCart(tx, cart)
    // Taking food out is always allowed: it is how a cart that breaks a new rule gets repaired.
    if (after >= before && after > 0 && problems[0]) throw problems[0]
    return view
  })
}

export async function viewCart(db: Db, user: UserContext): Promise<CartView> {
  const [cart] = await db.select().from(carts).where(eq(carts.user_id, user.userId))
  return (await loadCart(db, cart!)).view
}
