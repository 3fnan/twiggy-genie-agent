import { and, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { hashSecret, newSecret } from '../auth.ts'
import type { Db } from '../db/client.ts'
import { cartItems, carts, confirmations, orderItems, orders, restaurants } from '../db/schema.ts'
import { loadCart, lockCart } from './cart.ts'
import { DomainError } from './errors.ts'
import type { UserContext } from './profile.ts'

const CONFIRMATION_MINUTES = 10
const SECOND_CONFIRMATION_ABOVE = 2000

export const ORDER_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

const speed = Number(process.env.SIM_SPEED) || 1
/** Seconds after placing at which each status starts. The status is worked out on reading, so no background job can miss it. */
const TIMELINE: [seconds: number, status: OrderStatus][] = [[240, 'DELIVERED'], [150, 'OUT_FOR_DELIVERY'], [60, 'PREPARING'], [15, 'ACCEPTED'], [0, 'PLACED']]
const CANCEL_SECONDS = 60

const secondsSince = (date: Date) => ((Date.now() - date.getTime()) / 1000) * speed
const statusOf = (o: { placed_at: Date; cancelled_at: Date | null }): OrderStatus =>
  o.cancelled_at ? 'CANCELLED' : TIMELINE.find(([from]) => secondsSince(o.placed_at) >= from)?.[1] ?? 'PLACED'

async function issueConfirmation(tx: Db, userId: string, cart_version: number, total: number, is_second: boolean) {
  const confirmation_id = newSecret()
  const expires_at = new Date(Date.now() + CONFIRMATION_MINUTES * 60_000)
  await tx.insert(confirmations).values({ id_hash: hashSecret(confirmation_id), user_id: userId, cart_version, total, is_second, expires_at })
  return { confirmation_id, expires_at: expires_at.toISOString() }
}

/** Locks the cart and checks every rule, for both preview and place. */
async function checkedCart(tx: Db, userId: string) {
  const cart = await lockCart(tx, userId)
  const loaded = await loadCart(tx, cart)
  if (loaded.view.items.length === 0) throw new DomainError('EMPTY_CART', 'The cart is empty.', 'Add a dish first.')
  if (loaded.problems[0]) throw loaded.problems[0]
  return { cart, ...loaded }
}

export async function previewOrder(db: Db, user: UserContext) {
  return db.transaction(async tx => {
    const { cart, view, profile } = await checkedCart(tx, user.userId)
    const over_budget = view.total > profile.budget
    const warnings: string[] = []
    if (over_budget) warnings.push(`This is above the usual budget of ₹${profile.budget}.`)
    if (view.total > SECOND_CONFIRMATION_ABOVE) warnings.push(`Orders above ₹${SECOND_CONFIRMATION_ABOVE} need a second yes.`)
    return {
      restaurant: view.restaurant!, items: view.items, total: view.total, eta_minutes: view.eta_minutes!,
      address: `${profile.address}, ${profile.city}`, over_budget, warnings,
      ...(await issueConfirmation(tx, user.userId, cart.version, view.total, false)),
    }
  })
}
export type Preview = Awaited<ReturnType<typeof previewOrder>>

export type PlaceResult =
  | { status: 'placed'; order: OrderView }
  | { status: 'needs_second_confirmation'; confirmation_id: string; expires_at: string; total: number; message: string }

export async function placeOrder(db: Db, user: UserContext, confirmationId: string): Promise<PlaceResult> {
  return db.transaction(async tx => {
    // The cart lock comes first, so two calls with one ID cannot both get past the checks below.
    await lockCart(tx, user.userId)
    const [confirmation] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id_hash, hashSecret(confirmationId)), eq(confirmations.user_id, user.userId)))
    const again = 'Call preview_order, show the result to the user and wait for their yes.'
    if (!confirmation) throw new DomainError('CONFIRMATION_INVALID', 'That confirmation id is not valid.', again)
    if (confirmation.used_at) throw new DomainError('CONFIRMATION_INVALID', 'That confirmation id was already used.', 'Check track_order before trying again: the order may already be placed.')
    if (confirmation.expires_at.getTime() <= Date.now()) throw new DomainError('CONFIRMATION_EXPIRED', `Confirmations last ${CONFIRMATION_MINUTES} minutes and this one has expired.`, again)

    const { cart, view, profile } = await checkedCart(tx, user.userId)
    if (cart.version !== confirmation.cart_version || view.total !== confirmation.total) throw new DomainError('CART_CHANGED', 'The cart or profile changed after the preview.', again)
    await tx.update(confirmations).set({ used_at: new Date() }).where(eq(confirmations.id, confirmation.id))

    if (view.total > SECOND_CONFIRMATION_ABOVE && !confirmation.is_second) {
      return {
        status: 'needs_second_confirmation', total: view.total,
        message: `Not ordered yet. ₹${view.total} is above ₹${SECOND_CONFIRMATION_ABOVE}, so ask the user once more. After a new yes, call place_order with this new confirmation id.`,
        ...(await issueConfirmation(tx, user.userId, cart.version, view.total, true)),
      }
    }

    const [order] = await tx.insert(orders).values({
      user_id: user.userId, confirmation_id: confirmation.id, restaurant_id: view.restaurant!.id, total: view.total,
      eta_minutes: view.eta_minutes!, address: `${profile.address}, ${profile.city}`, placed_at: new Date(),
    }).returning()
    await tx.insert(orderItems).values(view.items.map(i => ({ order_id: order!.id, dish_id: i.dish_id, name: i.name, price: i.price, quantity: i.quantity })))
    await tx.delete(cartItems).where(eq(cartItems.cart_id, cart.id))
    await tx.update(carts).set({ version: sql`${carts.version} + 1`, avoid_allergens: [], max_total: null, max_eta_minutes: null }).where(eq(carts.id, cart.id))
    return { status: 'placed', order: (await readOrders(tx, user, order!.id))[0]! }
  })
}

/** The user's orders, newest first; just one when an id is given. */
async function readOrders(db: Db, user: UserContext, orderId?: string, limit = 50) {
  const rows = await db.select({ order: orders, restaurant: { id: restaurants.id, name: restaurants.name } }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurant_id))
    .where(and(eq(orders.user_id, user.userId), orderId === undefined ? undefined : eq(orders.id, orderId)))
    .orderBy(desc(orders.placed_at)).limit(limit)
  const items = rows.length === 0 ? [] : await db.select().from(orderItems).where(inArray(orderItems.order_id, rows.map(r => r.order.id))).orderBy(orderItems.dish_id)
  return rows.map(({ order, restaurant }) => ({
    id: order.id, status: statusOf(order), restaurant,
    items: items.filter(i => i.order_id === order.id).map(({ order_id: _, ...item }) => item),
    total: order.total, eta_minutes: order.eta_minutes, address: order.address, placed_at: order.placed_at.toISOString(),
  }))
}
export type OrderView = Awaited<ReturnType<typeof readOrders>>[number]

export const listOrders = (db: Db, user: UserContext): Promise<OrderView[]> => readOrders(db, user)

/** The dishes this user ordered most often, with the restaurant to find them in. */
export async function usualDishes(db: Db, user: UserContext) {
  const times = count()
  return db.select({ dish_id: orderItems.dish_id, name: orderItems.name, restaurant: restaurants.name, times }).from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.order_id)).innerJoin(restaurants, eq(restaurants.id, orders.restaurant_id))
    .where(and(eq(orders.user_id, user.userId), isNull(orders.cancelled_at)))
    .groupBy(orderItems.dish_id, orderItems.name, restaurants.name).orderBy(desc(times), orderItems.dish_id).limit(3)
}

/** Without an id: the latest order. */
export async function trackOrder(db: Db, user: UserContext, orderId?: string): Promise<OrderView> {
  const isId = orderId === undefined || z.uuid().safeParse(orderId).success
  const [order] = isId ? await readOrders(db, user, orderId, 1) : []
  if (!order) throw new DomainError('NOT_FOUND', orderId === undefined ? 'This user has no orders yet.' : 'No such order.')
  return order
}

export async function cancelOrder(db: Db, user: UserContext, orderId: string): Promise<OrderView> {
  const order = await trackOrder(db, user, orderId)
  if (order.status === 'CANCELLED') return order
  const [cancelled] = await db.update(orders).set({ cancelled_at: new Date() }).where(and(
    eq(orders.id, order.id), eq(orders.user_id, user.userId), isNull(orders.cancelled_at),
    gt(orders.placed_at, new Date(Date.now() - (CANCEL_SECONDS * 1000) / speed)),
  )).returning({ id: orders.id })
  if (!cancelled) throw new DomainError('TOO_LATE_TO_CANCEL', 'The restaurant is already preparing this order, so it can no longer be cancelled.')
  return trackOrder(db, user, orderId)
}
