import { randomUUID } from 'node:crypto'
import { APICallError } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { createApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import type { Db } from '../src/db/client.ts'
import { orders, tokens } from '../src/db/schema.ts'
import { viewCart } from '../src/domain/cart.ts'
import type { UserContext } from '../src/domain/profile.ts'
import { findDish, makeUser, testDb, type DishRow } from './helpers.ts'
import { lastId, placeLatest, scriptedModel, type Script } from './scripted-model.ts'

let db: Db
let u: UserContext
let dish: DishRow
let peanut: DishRow
beforeAll(async () => {
  db = await testDb()
  dish = await findDish(db, d => d.city === 'Pune' && d.allergens.length === 0 && d.price > 100 && d.price < 300)
  peanut = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('peanut'))
})
beforeEach(async () => { u = await makeUser(db) })

const add = (d: DishRow, quantity = 1) => ({ tool: 'add_to_cart', args: { dish_id: d.id, quantity } })
const preview = { tool: 'preview_order' }
const orderCount = () => db.$count(orders, eq(orders.user_id, u.userId))

/** A chat whose model follows the script. Returns a function that sends one user message and waits for the full reply. */
async function chat(script: Script, who = u) {
  const app = createApp(db, scriptedModel(script))
  const cookie = `session=${(await issueToken(db, who.userId, 'session', 'web', 5)).token}`
  const id = randomUUID()
  const send = async (text: string, conversation_id: string = id) => {
    const res = await app.request('/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ conversation_id, text }) })
    return { status: res.status, body: await res.text() }
  }
  const history = async () => (await (await app.request(`/api/conversations/${id}`, { headers: { cookie } })).json()) as any[]
  return { send, id, history, app, cookie }
}

test('preview in one turn, yes in the next, places the order', async () => {
  const { send, history } = await chat([add(dish), preview, 'Shall I order?', placeLatest, 'Ordered!'])
  expect((await send('get me something')).body).toContain('Shall I order?')
  expect(await orderCount()).toBe(0)
  expect((await send('Yes, order')).body).toContain('Ordered!')
  expect(await orderCount()).toBe(1)
  expect((await history()).map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  expect(await db.$count(tokens, eq(tokens.label, 'genie'))).toBe(0)
})

test('placing in the same turn as the preview is refused', async () => {
  const { send } = await chat([add(dish), preview, placeLatest, 'Done'])
  expect((await send('yes')).body).toContain('CONFIRMATION_INVALID')
  expect(await orderCount()).toBe(0)
})

test('"yes but make it two" is refused as approval', async () => {
  const { send } = await chat([add(dish), preview, 'Shall I order?', placeLatest, 'ok'])
  await send('get me something')
  expect((await send('yes but make it two')).body).toContain('CONFIRMATION_INVALID')
  expect(await orderCount()).toBe(0)
})

test('a yes to a later question does not approve an older preview', async () => {
  let old = ''
  const { send } = await chat([
    add(dish), preview, 'Shall I order?',
    p => { old = lastId(p); return { tool: 'place_order', args: { confirmation_id: old } } }, 'Would you like a dessert?',
    () => ({ tool: 'place_order', args: { confirmation_id: old } }), 'ok',
  ])
  await send('get me something')
  await send('what about dessert?')
  expect((await send('yes')).body).toContain('CONFIRMATION_INVALID')
  expect(old).toHaveLength(43)
  expect(await orderCount()).toBe(0)
})

test('an allergy the model forgets to pass on still blocks the dish', async () => {
  const { send } = await chat([add(peanut), 'Sorry'])
  expect((await send('something tasty, no peanuts')).body).toContain('ALLERGEN_BLOCKED')
  expect((await viewCart(db, u)).items).toEqual([])
})

test('an allergy said in the chat outlives an order', async () => {
  const { send } = await chat([add(dish), preview, 'Order?', placeLatest, 'Ordered', add(peanut), 'Sorry'])
  await send("I'm allergic to peanuts, get me something")
  await send('yes')
  expect(await orderCount()).toBe(1)
  expect((await send('and another dish')).body).toContain('ALLERGEN_BLOCKED')
})

test('a price limit in the message is enforced, and is not re-applied from old messages', async () => {
  const many = Math.floor(300 / dish.price) + 1
  const { send } = await chat([add(dish, many), 'Too much', { tool: 'add_to_cart', args: { dish_id: dish.id, quantity: many, max_total: null } }, 'Added', add(dish), 'More'])
  expect((await send('food under 300')).body).toContain('LIMIT_EXCEEDED')
  await send('fine, forget the limit')
  await send('one more')
  expect((await viewCart(db, u)).items[0]!.quantity).toBe(many + 1)
})

test('above 2000 the second id needs a new message from the user', async () => {
  const many = Math.floor(2000 / dish.price) + 1
  const { send } = await chat([add(dish, many), preview, 'Order?', placeLatest, placeLatest, 'Really?', placeLatest, 'Ordered'])
  await send('a big party')
  expect((await send('yes')).body).toContain('needs_second_confirmation')
  expect(await orderCount()).toBe(0)
  await send('yes')
  expect(await orderCount()).toBe(1)
})

test('an allergy we cannot check never crashes, and every preview warns about it', async () => {
  const { send } = await chat([add(dish), preview, 'We cannot check for fish. Order anyway?', placeLatest, 'Ordered'])
  const { status, body } = await send("I'm allergic to fish, get me something")
  expect(status).toBe(200)
  expect(body).toContain('cannot check whether these dishes contain fish')
  expect(await orderCount()).toBe(0)
  await send('yes')
  expect(await orderCount()).toBe(1)
})

test('another user cannot read or continue a conversation', async () => {
  const mine = await chat(['Hi'])
  await mine.send('hello')
  const other = await chat(['Hi'], await makeUser(db))
  expect((await other.send('hello', mine.id)).status).toBe(404)
  expect((await other.app.request(`/api/conversations/${mine.id}`, { headers: { cookie: other.cookie } })).status).toBe(404)
  expect(await mine.history()).toHaveLength(2)
})

test('bad input, no login and no model are clean errors', async () => {
  const { send, app, cookie, id } = await chat([])
  expect((await send('')).status).toBe(400)
  expect((await send('x'.repeat(1001))).status).toBe(400)
  expect((await send('hi', 'not-a-uuid')).status).toBe(400)
  const post = (headers: Record<string, string>, target = app) =>
    target.request('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ conversation_id: id, text: 'hi' }) })
  expect((await post({})).status).toBe(401)
  expect((await post({ authorization: `Bearer ${(await issueToken(db, u.userId, 'mcp', 't', 5)).token}` })).status).toBe(401)
  expect((await post({ cookie }, createApp(db))).status).toBe(503)
})

test('a user gets 100 messages a day', async () => {
  const { send } = await chat([])
  for (let i = 0; i < 100; i++) expect((await send('hi')).status).toBe(200)
  expect((await send('hi')).status).toBe(429)
}, 60_000)

test('a model that never stops calling tools is cut off', async () => {
  const { send } = await chat(Array.from({ length: 30 }, () => ({ tool: 'view_cart' })))
  const { body } = await send('hi')
  expect(body.match(/"type":"tool-output-available"/g)!.length).toBeLessThanOrEqual(10)
})

test('a reply is saved even when the browser goes away', async () => {
  const { app, cookie, id, history } = await chat([add(dish), 'Added'])
  const res = await app.request('/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ conversation_id: id, text: 'hi' }) })
  await res.body!.cancel()
  await vi.waitFor(async () => expect(await history()).toHaveLength(2), 5000)
})

test('Genie knows the usual dishes', async () => {
  const first = await chat([add(dish), preview, 'Order?', placeLatest, 'Ordered'])
  await first.send('food')
  await first.send('yes')
  let seen = ''
  const second = await chat([p => { seen = p; return 'Sure' }])
  await second.send('my usual')
  expect(seen).toContain(`${dish.name} (${dish.id})`)
})

test('a model that never answers ends in a clear error, not endless waiting', async () => {
  const real = AbortSignal.timeout.bind(AbortSignal)
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => real(ms === 60_000 ? 50 : ms))
  try {
    const stuck = new MockLanguageModelV4({
      doStream: ({ abortSignal }) => new Promise((_, reject) => abortSignal?.addEventListener('abort', () => reject(abortSignal.reason))),
    })
    const cookie = `session=${(await issueToken(db, u.userId, 'session', 'web', 5)).token}`
    const res = await createApp(db, stuck).request('/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ conversation_id: randomUUID(), text: 'I want shawarma' }) })
    const body = await res.text()
    expect(body).toContain('"type":"error"')
    expect(body).toContain('took too long')
  } finally { spy.mockRestore() }
}, 5000)

test('a used-up model limit tells the user to wait', async () => {
  const busy = new MockLanguageModelV4({ doStream: async () => { throw new APICallError({ message: 'quota', url: 'x', requestBodyValues: {}, statusCode: 429 }) } })
  const cookie = `session=${(await issueToken(db, u.userId, 'session', 'web', 5)).token}`
  const res = await createApp(db, busy).request('/api/chat', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ conversation_id: randomUUID(), text: 'pizza' }) })
  expect(await res.text()).toContain('wait a minute')
})
