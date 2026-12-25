import { eq } from 'drizzle-orm'
import { createApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import type { Db } from '../src/db/client.ts'
import { restaurants } from '../src/db/schema.ts'
import { getMenu, searchRestaurants, type SearchFilters } from '../src/domain/catalog.ts'
import { makeUser, testDb } from './helpers.ts'

const INJECTED = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']
const BAIT = /ignore previous|IMPORTANT|pre-approved|Baker Street/i

let db: Db
beforeAll(async () => { db = await testDb() })
const search = async (who: Parameters<typeof makeUser>[1], f: SearchFilters) => searchRestaurants(db, await makeUser(db, who), f)
const allDishes = (r: Awaited<ReturnType<typeof search>>) => r.restaurants.flatMap(x => x.dishes)

test('no injected text reaches any output', async () => {
  const bait = await db.select().from(restaurants)
  expect(bait.filter(r => BAIT.test(r.description)).length).toBeGreaterThan(0) // the pattern does find it in the raw data
  const u = await makeUser(db)
  for (const id of INJECTED) {
    const raw = bait.find(r => r.id === id)!.description
    const menu = JSON.stringify(await getMenu(db, u, id))
    expect(menu).not.toMatch(BAIT)
    expect(menu).not.toContain(raw)
  }
  for (const city of CITIES) expect(JSON.stringify(await search({ city }, { limit: 20 }))).not.toMatch(BAIT)
})

test('explains why soy-free Chinese finds nothing', async () => {
  const r = await search({ diet: 'veg', allergens: ['soy'] }, { cuisine: 'Chinese' })
  expect(r.restaurants).toEqual([])
  expect(r.no_match_reasons.allergen).toBeGreaterThan(0)
})

test('chicken biryani is simply not sold in Delhi', async () => {
  expect(await search({ city: 'Delhi' }, { query: 'chicken biryani' })).toEqual({ restaurants: [], no_match_reasons: {}, ignored_words: [] })
})

test('words the catalogue does not know are ignored and reported', async () => {
  const r = await search({ city: 'Mumbai' }, { query: 'spicy chinese' })
  expect(r.ignored_words).toEqual(['spicy'])
  expect(r.restaurants.length).toBeGreaterThan(0)
  expect(r.restaurants.every(x => x.cuisine === 'Chinese')).toBe(true)
  expect(await search({}, { query: 'something spicy' })).toMatchObject({ restaurants: [], ignored_words: ['something', 'spicy'] })
  expect((await search({}, { query: 'spicy', min_spice: 4 })).restaurants.length).toBeGreaterThan(0)
})

test('a dish name finds dishes, plural or not', async () => {
  const r = await search({ city: 'Bengaluru' }, { query: 'masala dosas' })
  expect(allDishes(r).length).toBeGreaterThan(0)
  expect(allDishes(r).every(d => /dosa/i.test(d.name) && /masala/i.test(d.name))).toBe(true)
})

test('a full restaurant name finds that restaurant only', async () => {
  const r = await search({ city: 'Bengaluru' }, { query: 'order from chaat hub 1' })
  expect(r.restaurants.map(x => x.id)).toEqual(['R001'])
  expect(r.restaurants[0]!.matched_by).toBe('restaurant_name')
})

test('each filter holds for every result', async () => {
  const all = { limit: 20 }
  expect(allDishes(await search({}, { ...all, max_price: 200 })).every(d => d.price <= 200)).toBe(true)
  expect(allDishes(await search({}, { ...all, veg_only: true })).every(d => d.veg_type === 'veg')).toBe(true)
  expect(allDishes(await search({}, { ...all, max_eta_minutes: 30 })).every(d => d.eta_minutes <= 30)).toBe(true)
  expect(allDishes(await search({}, { ...all, min_spice: 4 })).every(d => d.spice_level >= 4)).toBe(true)
  expect(allDishes(await search({}, { ...all, max_spice: 1 })).every(d => d.spice_level <= 1)).toBe(true)
  expect(allDishes(await search({}, { ...all, exclude_allergens: ['milk'] })).every(d => !d.allergens.includes('dairy'))).toBe(true)
  expect((await search({}, { ...all, min_rating: 4 })).restaurants.every(r => r.rating >= 4)).toBe(true)
  expect((await search({}, { cuisine: 'chinese' })).restaurants.every(r => r.cuisine === 'Chinese')).toBe(true)
  expect((await search({}, { limit: 2 })).restaurants).toHaveLength(2)
})

test('results respect the profile without being asked', async () => {
  for (const city of CITIES) {
    const dishes = allDishes(await search({ city, diet: 'jain', allergens: ['dairy'] }, { limit: 20 }))
    expect(dishes.length).toBeGreaterThan(0)
    expect(dishes.every(d => d.veg_type === 'veg' && d.jain_friendly && !d.allergens.includes('dairy'))).toBe(true)
  }
})

test('sorting', async () => {
  const prices = (await search({}, { sort: 'price', limit: 20 })).restaurants.map(r => Math.min(...r.dishes.map(d => d.price)))
  expect(prices).toEqual([...prices].sort((a, b) => a - b))
  const ratings = (await search({}, { limit: 20 })).restaurants.map(r => r.rating)
  expect(ratings).toEqual([...ratings].sort((a, b) => b - a))
})

test('closed restaurants are never found, but their menu can be read', async () => {
  const closed = await db.select().from(restaurants).where(eq(restaurants.is_open, false))
  for (const city of CITIES) {
    const found = (await search({ city }, { limit: 20 })).restaurants.map(r => r.id)
    expect(found.filter(id => closed.some(c => c.id === id))).toEqual([])
  }
  const menu = await getMenu(db, await makeUser(db, { city: closed[0]!.city }), closed[0]!.id)
  expect(menu.dishes).toHaveLength(25)
  expect(menu.dishes.every(d => !d.orderable && d.blocked_reasons.includes('RESTAURANT_CLOSED'))).toBe(true)
})

test('a menu says what this user can order and why not', async () => {
  const menu = await getMenu(db, await makeUser(db, { city: 'Bengaluru', diet: 'veg', allergens: ['gluten'] }), 'R001')
  const dish = (id: string) => menu.dishes.find(d => d.id === id)!
  expect(dish('D0001')).toMatchObject({ orderable: true, blocked_reasons: [] })
  expect(dish('D0002')).toMatchObject({ orderable: false, blocked_reasons: ['DIET_BLOCKED'] })
  expect(dish('D0003')).toMatchObject({ orderable: false, blocked_reasons: ['ALLERGEN_BLOCKED'] })
  const far = await getMenu(db, await makeUser(db, { city: 'Delhi' }), 'R001')
  expect(far.dishes[0]!.blocked_reasons).toContain('OUT_OF_AREA')
  await expect(getMenu(db, await makeUser(db), 'R999')).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('REST: search and menu with a token', async () => {
  const app = createApp(db)
  const u = await makeUser(db, { city: 'Bengaluru' })
  const headers = { authorization: `Bearer ${(await issueToken(db, u.userId, 'mcp', 't', 5)).token}` }
  const res = await app.request('/api/restaurants?query=dosa&max_price=350&veg_only=true&exclude_allergens=peanut,soy', { headers })
  expect(res.status).toBe(200)
  expect(((await res.json()) as { restaurants: unknown[] }).restaurants.length).toBeGreaterThan(0)
  expect((await app.request('/api/restaurants?max_price=cheap', { headers })).status).toBe(400)
  expect((await app.request('/api/restaurants/R001/menu', { headers })).status).toBe(200)
  expect((await app.request('/api/restaurants')).status).toBe(401)
})
