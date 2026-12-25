import type { Db } from '../src/db/client.ts'
import { addToCart, viewCart } from '../src/domain/cart.ts'
import type { UserContext } from '../src/domain/profile.ts'
import { findDish, makeUser, testDb, type DishRow } from './helpers.ts'

let db: Db
let u: UserContext
let plain: DishRow // allergen-free veg dish in Pune, 100 to 300 rupees
beforeAll(async () => {
  db = await testDb()
  plain = await findDish(db, d => d.city === 'Pune' && d.veg_type === 'veg' && d.allergens.length === 0 && d.price >= 100 && d.price <= 300)
})
beforeEach(async () => { u = await makeUser(db) })

/** The add is refused with this code and the items stay as they were. */
async function refused(code: string, who: UserContext, args: Parameters<typeof addToCart>[2]) {
  const before = (await viewCart(db, who)).items
  await expect(addToCart(db, who, args)).rejects.toMatchObject({ code })
  expect((await viewCart(db, who)).items).toEqual(before)
}

test('adding, adding again, setting and removing', async () => {
  let cart = await addToCart(db, u, { dish_id: plain.id })
  expect(cart).toMatchObject({ total: plain.price, items: [{ dish_id: plain.id, quantity: 1 }] })
  cart = await addToCart(db, u, { dish_id: plain.id, quantity: 2 })
  expect(cart.items[0]!.quantity).toBe(3)
  cart = await addToCart(db, u, { dish_id: plain.id, quantity: 2, mode: 'set' })
  expect(cart.total).toBe(plain.price * 2)
  expect(cart.eta_minutes).toBeGreaterThanOrEqual(plain.prep_minutes)
  cart = await addToCart(db, u, { dish_id: plain.id, quantity: 0, mode: 'set' })
  expect(cart).toMatchObject({ items: [], total: 0, restaurant: null, eta_minutes: null })
})

test('allergens in the profile are refused', async () => {
  const dairy = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('dairy'))
  await refused('ALLERGEN_BLOCKED', await makeUser(db, { allergens: ['milk'] }), { dish_id: dairy.id })
})

test('a dish outside the diet is refused', async () => {
  const egg = await findDish(db, d => d.city === 'Pune' && d.veg_type === 'egg')
  await refused('DIET_BLOCKED', await makeUser(db, { diet: 'veg' }), { dish_id: egg.id })
})

test('closed restaurants, other cities and unknown dishes are refused', async () => {
  const closed = await findDish(db, () => true, false)
  await refused('RESTAURANT_CLOSED', await makeUser(db, { city: closed.city }), { dish_id: closed.id })
  await refused('OUT_OF_AREA', u, { dish_id: (await findDish(db, d => d.city === 'Delhi')).id })
  await refused('NOT_FOUND', u, { dish_id: 'D9999' })
})

test.each([[0, 'add'], [51, 'add'], [-1, 'set'], [51, 'set'], [1.5, 'add']] as const)('quantity %s with %s is refused', async (quantity, mode) => {
  await refused('INVALID_INPUT', u, { dish_id: plain.id, quantity, mode })
})

test('the 50 limit counts what is already there', async () => {
  await addToCart(db, u, { dish_id: plain.id, quantity: 30 })
  await refused('INVALID_INPUT', u, { dish_id: plain.id, quantity: 21 })
})

test('a second restaurant needs replace_cart', async () => {
  const other = await findDish(db, d => d.city === 'Pune' && d.restaurant_id !== plain.restaurant_id)
  await addToCart(db, u, { dish_id: plain.id })
  await refused('DIFFERENT_RESTAURANT', u, { dish_id: other.id })
  const cart = await addToCart(db, u, { dish_id: other.id, replace_cart: true })
  expect(cart.items.map(i => i.dish_id)).toEqual([other.id])
  // The flag does nothing within one restaurant: assistants may send it every time.
  const second = await findDish(db, d => d.restaurant_id === other.restaurant_id && d.id !== other.id)
  expect((await addToCart(db, u, { dish_id: second.id, replace_cart: true })).items).toHaveLength(2)
})

test('a stated price limit holds, and can be replaced or removed', async () => {
  const quantity = Math.floor(300 / plain.price) + 1
  await refused('LIMIT_EXCEEDED', u, { dish_id: plain.id, quantity, max_total: 300 })
  await refused('LIMIT_EXCEEDED', u, { dish_id: plain.id, quantity }) // still remembered
  await addToCart(db, u, { dish_id: plain.id, quantity, max_total: quantity * plain.price }) // exactly at the limit
  expect((await addToCart(db, u, { dish_id: plain.id, max_total: null })).limits.max_total).toBeNull()
})

test('a stated time limit holds', async () => {
  await refused('LIMIT_EXCEEDED', u, { dish_id: plain.id, max_eta_minutes: 1 })
})

test('a stated allergy lasts, even after a refusal or a new restaurant', async () => {
  const peanut = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('peanut'))
  await refused('ALLERGEN_BLOCKED', u, { dish_id: peanut.id, avoid_allergens: ['peanuts'] })
  await addToCart(db, u, { dish_id: plain.id })
  await refused('ALLERGEN_BLOCKED', u, { dish_id: peanut.id, replace_cart: true })
  const other = await findDish(db, d => d.city === 'Pune' && d.restaurant_id !== plain.restaurant_id && d.allergens.length === 0)
  await addToCart(db, u, { dish_id: other.id, replace_cart: true, avoid_allergens: [] })
  await refused('ALLERGEN_BLOCKED', u, { dish_id: peanut.id, replace_cart: true })
})

test('a cart that broke a new rule shows the problem and can be repaired', async () => {
  const soy = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('soy'))
  await addToCart(db, u, { dish_id: soy.id, quantity: 3 })
  await refused('ALLERGEN_BLOCKED', u, { dish_id: soy.id, avoid_allergens: ['soy'] })
  expect((await viewCart(db, u)).problems[0]).toMatchObject({ code: 'ALLERGEN_BLOCKED' })
  expect((await addToCart(db, u, { dish_id: soy.id, quantity: 0, mode: 'set' })).problems).toEqual([])
})
