import { eq } from 'drizzle-orm'
import { createApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import type { Db } from '../src/db/client.ts'
import { orders } from '../src/db/schema.ts'
import { addToCart, viewCart } from '../src/domain/cart.ts'
import { DomainError } from '../src/domain/errors.ts'
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder, usualDishes } from '../src/domain/orders.ts'
import { updateProfile, type UserContext } from '../src/domain/profile.ts'
import { findDish, makeUser, reload, testDb, type DishRow } from './helpers.ts'

let db: Db
let u: UserContext
let dairy: DishRow
beforeAll(async () => {
  db = await testDb()
  dairy = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('dairy') && d.price < 400)
})
beforeEach(async () => {
  u = await makeUser(db)
  await addToCart(db, u, { dish_id: dairy.id })
})
afterEach(() => { vi.useRealTimers() })

const orderCount = (who: UserContext) => db.$count(orders, eq(orders.user_id, who.userId))
const preview = async (who = u) => (await previewOrder(db, who)).confirmation_id
async function place(who = u) {
  const r = await placeOrder(db, who, await preview(who))
  if (r.status !== 'placed') throw new Error('expected an order')
  return r.order
}
const freeze = (at = Date.now()) => { vi.useFakeTimers({ toFake: ['Date'], now: at }); return at }

test('preview, place, and an empty cart afterwards', async () => {
  const p = await previewOrder(db, u)
  expect(p).toMatchObject({ total: dairy.price, over_budget: false, items: [{ dish_id: dairy.id, quantity: 1 }] })
  const r = await placeOrder(db, u, p.confirmation_id)
  expect(r).toMatchObject({ status: 'placed', order: { status: 'PLACED', total: dairy.price, items: [{ name: dairy.name, quantity: 1 }] } })
  expect((await viewCart(db, u)).items).toEqual([])
  await expect(previewOrder(db, u)).rejects.toMatchObject({ code: 'EMPTY_CART' })
})

test('one ID used twice at once makes one order', async () => {
  const id = await preview()
  const r = await Promise.allSettled([placeOrder(db, u, id), placeOrder(db, u, id)])
  expect(r.filter(x => x.status === 'fulfilled')).toHaveLength(1)
  expect(await orderCount(u)).toBe(1)
})

test('two different IDs for one cart make one order', async () => {
  const ids = [await preview(), await preview()]
  const r = await Promise.allSettled(ids.map(id => placeOrder(db, u, id)))
  expect(r.filter(x => x.status === 'fulfilled')).toHaveLength(1)
  expect(await orderCount(u)).toBe(1)
})

test('above 2000 never places on the first call', async () => {
  await addToCart(db, u, { dish_id: dairy.id, mode: 'set', quantity: Math.floor(2000 / dairy.price) + 1 })
  const first = await placeOrder(db, u, await preview())
  if (first.status !== 'needs_second_confirmation') throw new Error('placed too early')
  expect(await orderCount(u)).toBe(0)
  expect((await placeOrder(db, u, first.confirmation_id)).status).toBe('placed')
})

test('a second ID dies when the cart changes', async () => {
  await addToCart(db, u, { dish_id: dairy.id, mode: 'set', quantity: Math.floor(2000 / dairy.price) + 1 })
  const first = await placeOrder(db, u, await preview())
  if (first.status !== 'needs_second_confirmation') throw new Error('placed too early')
  await addToCart(db, u, { dish_id: dairy.id })
  await expect(placeOrder(db, u, first.confirmation_id)).rejects.toMatchObject({ code: 'CART_CHANGED' })
})

test('exactly 2000 places at once', async () => {
  const dish = await findDish(db, d => 2000 % d.price === 0 && 2000 / d.price <= 50)
  const who = await makeUser(db, { city: dish.city })
  await addToCart(db, who, { dish_id: dish.id, quantity: 2000 / dish.price })
  expect(await place(who)).toMatchObject({ total: 2000 })
})

test('an allergy added after the dish still blocks the order', async () => {
  const id = await preview()
  await updateProfile(db, u, { allergens: ['dairy'] })
  await expect(placeOrder(db, await reload(db, u), id)).rejects.toThrow(DomainError)
  await expect(previewOrder(db, await reload(db, u))).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' })
  await expect(previewOrder(db, u)).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' }) // even with a stale profile in hand
  expect(await orderCount(u)).toBe(0)
})

test('made-up, reused, foreign and expired IDs fail', async () => {
  const id = await preview()
  await expect(placeOrder(db, u, 'yes')).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' })
  await expect(placeOrder(db, await makeUser(db), id)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' })
  await placeOrder(db, u, id)
  await addToCart(db, u, { dish_id: dairy.id })
  await expect(placeOrder(db, u, id)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' })
  const start = freeze()
  const late = await preview()
  vi.setSystemTime(start + 10 * 60_000)
  await expect(placeOrder(db, u, late)).rejects.toMatchObject({ code: 'CONFIRMATION_EXPIRED' })
  expect(await orderCount(u)).toBe(1)
})

test('a changed cart needs a new preview', async () => {
  const id = await preview()
  await addToCart(db, u, { dish_id: dairy.id })
  await expect(placeOrder(db, u, id)).rejects.toMatchObject({ code: 'CART_CHANGED' })
  expect(await orderCount(u)).toBe(0)
})

test('going over the profile budget warns but does not block', async () => {
  const who = await makeUser(db, { budget: 50 })
  await addToCart(db, who, { dish_id: dairy.id })
  const p = await previewOrder(db, who)
  expect(p.over_budget).toBe(true)
  expect(p.warnings.join()).toContain('50')
  expect((await placeOrder(db, who, p.confirmation_id)).status).toBe('placed')
})

test('limits stated for one order end when it is placed', async () => {
  await addToCart(db, u, { dish_id: dairy.id, avoid_allergens: ['shellfish'], max_total: 5000 })
  await place()
  expect((await viewCart(db, u)).limits).toEqual({ avoid_allergens: [], max_total: null, max_eta_minutes: null })
})

test('status follows the clock', async () => {
  const start = freeze()
  const { id } = await place()
  for (const [seconds, status] of [[0, 'PLACED'], [14, 'PLACED'], [15, 'ACCEPTED'], [60, 'PREPARING'], [150, 'OUT_FOR_DELIVERY'], [240, 'DELIVERED']] as const) {
    vi.setSystemTime(start + seconds * 1000)
    expect((await trackOrder(db, u, id)).status).toBe(status)
  }
  expect((await trackOrder(db, u)).id).toBe(id)
  expect((await listOrders(db, u)).map(o => o.id)).toEqual([id])
})

test('cancelling works until the kitchen starts', async () => {
  const start = freeze()
  const a = await place()
  vi.setSystemTime(start + 59_000)
  expect((await cancelOrder(db, u, a.id)).status).toBe('CANCELLED')
  vi.setSystemTime(start + 500_000)
  expect((await trackOrder(db, u, a.id)).status).toBe('CANCELLED')
  await addToCart(db, u, { dish_id: dairy.id })
  const b = await place()
  vi.setSystemTime(start + 560_000)
  await expect(cancelOrder(db, u, b.id)).rejects.toMatchObject({ code: 'TOO_LATE_TO_CANCEL' })
})

test('another user cannot see or cancel an order', async () => {
  const { id } = await place()
  const other = await makeUser(db)
  for (const attempt of [() => trackOrder(db, other, id), () => cancelOrder(db, other, id), () => trackOrder(db, other), () => trackOrder(db, u, 'nonsense')])
    await expect(attempt()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await trackOrder(db, u, id)).status).toBe('PLACED')
  expect(await listOrders(db, other)).toEqual([])
})

test('REST: cart to order', async () => {
  const app = createApp(db)
  const headers = { authorization: `Bearer ${(await issueToken(db, u.userId, 'mcp', 't', 5)).token}`, 'content-type': 'application/json' }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: await res.json() as any }
  }
  expect((await call('POST', '/api/cart/items', { dish_id: dairy.id, quantity: 2, mode: 'set' })).body.total).toBe(dairy.price * 2)
  expect((await call('GET', '/api/cart')).body.items).toHaveLength(1)
  const { body: p } = await call('POST', '/api/orders/preview')
  expect((await call('POST', '/api/orders', { confirmation_id: 'fake' })).status).toBe(409)
  const { body: placed } = await call('POST', '/api/orders', { confirmation_id: p.confirmation_id })
  expect(placed.status).toBe('placed')
  expect((await call('GET', '/api/orders')).body).toHaveLength(1)
  expect((await call('GET', `/api/orders/${placed.order.id}`)).body.status).toBe('PLACED')
  expect((await call('POST', `/api/orders/${placed.order.id}/cancel`)).body.status).toBe('CANCELLED')
})

test('live tracking sends each status once and stops at the end', async () => {
  const { id } = await place()
  await db.update(orders).set({ placed_at: new Date(Date.now() - 239_000) }).where(eq(orders.id, id))
  const app = createApp(db)
  const events = async (who: UserContext) =>
    app.request(`/api/orders/${id}/events`, { headers: { cookie: `session=${(await issueToken(db, who.userId, 'session', 'web', 5)).token}` } })
  expect((await events(await makeUser(db))).status).toBe(404)
  const text = await (await events(u)).text()
  expect(text.match(/data: \w+/g)).toEqual(['data: OUT_FOR_DELIVERY', 'data: DELIVERED'])
})

test('the usual is what was ordered most, without cancelled orders', async () => {
  expect(await usualDishes(db, u)).toEqual([])
  const other = await findDish(db, d => d.restaurant_id === dairy.restaurant_id && d.id !== dairy.id)
  await place()
  for (const dish of [dairy, other]) { await addToCart(db, u, { dish_id: dish.id }); await place() }
  for (let i = 0; i < 2; i++) { await addToCart(db, u, { dish_id: other.id }); await cancelOrder(db, u, (await place()).id) }
  expect((await usualDishes(db, u)).map(d => [d.dish_id, d.times])).toEqual([[dairy.id, 2], [other.id, 1]])
})
