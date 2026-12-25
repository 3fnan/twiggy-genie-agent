import { Client as ClientV2, StreamableHTTPClientTransport as TransportV2 } from '@modelcontextprotocol/client'
import { Client as ClientV1 } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport as TransportV1 } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { createApp } from '../src/app.ts'
import type { Db } from '../src/db/client.ts'
import { orders } from '../src/db/schema.ts'
import { userFromToken } from '../src/auth.ts'
import { findDish, testDb } from './helpers.ts'

const TOOLS = ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']
const URL_ = new URL('http://localhost/mcp')

let db: Db
let app: ReturnType<typeof createApp>
beforeAll(async () => { db = await testDb(); app = createApp(db) })

async function evalToken(body: object = {}) {
  const res = await app.request('/api/eval/token', { method: 'POST', body: JSON.stringify({ diet: 'nonveg', allergens: ['peanut'], city: 'Pune', budget: 500, ...body }) })
  return ((await res.json()) as { token: string }).token
}
type Result = { isError?: boolean; structuredContent?: any; content: { text: string }[] }
type Caller = { list(): Promise<any[]>; call(name: string, args?: object): Promise<Result> }

async function connect(version: 'v1' | 'v2', token: string): Promise<Caller> {
  const options = {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url: string | URL, init?: RequestInit) => app.request(url.toString(), init),
  }
  const client = version === 'v1' ? new ClientV1({ name: 'test', version: '1' }) : new ClientV2({ name: 'test', version: '1' })
  await client.connect((version === 'v1' ? new TransportV1(URL_, options) : new TransportV2(URL_, options)) as any)
  return {
    list: async () => (await client.listTools()).tools,
    call: async (name, args = {}) => (await client.callTool({ name, arguments: args as Record<string, unknown> })) as unknown as Result,
  }
}

describe.each(['v1', 'v2'] as const)('with a %s client', version => {
  test('lists exactly the 8 tools with input and output schemas', async () => {
    const tools = await (await connect(version, await evalToken())).list()
    expect(tools.map(t => t.name).sort()).toEqual(TOOLS)
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object')
      expect(Object.keys(t.outputSchema.properties).length).toBeGreaterThan(0)
      expect(t.description.length).toBeGreaterThan(20)
      expect(JSON.stringify(t.inputSchema)).not.toMatch(/user_id/)
    }
    expect(tools.find(t => t.name === 'place_order').annotations.destructiveHint).toBe(true)
  })

  test('search, menu, add, view, preview, place, track, cancel', async () => {
    const { call } = await connect(version, await evalToken())
    const ok = async (name: string, args?: object) => {
      const r = await call(name, args)
      expect(r.isError, r.content[0]?.text).toBeFalsy()
      expect(JSON.parse(r.content[0]!.text)).toEqual(r.structuredContent)
      return r.structuredContent
    }
    const found = await ok('search_restaurants', { max_price: 300 })
    await ok('get_menu', { restaurant_id: found.restaurants[0].id })
    const cart = await ok('add_to_cart', { dish_id: found.restaurants[0].dishes[0].id })
    expect(await ok('view_cart')).toEqual(cart)
    const p = await ok('preview_order')
    const placed = await ok('place_order', { confirmation_id: p.confirmation_id })
    expect(placed.status).toBe('placed')
    expect((await ok('track_order')).id).toBe(placed.order.id)
    expect((await ok('cancel_order', { order_id: placed.order.id })).status).toBe('CANCELLED')
    expect((await ok('track_order', { order_id: placed.order.id })).status).toBe('CANCELLED')
  })

  test('refusals come back as tool errors with a code', async () => {
    const { call } = await connect(version, await evalToken())
    const peanut = await findDish(db, d => d.city === 'Pune' && d.allergens.includes('peanut'))
    const blocked = await call('add_to_cart', { dish_id: peanut.id })
    expect(blocked.isError).toBe(true)
    expect(JSON.parse(blocked.content[0]!.text)).toMatchObject({ code: 'ALLERGEN_BLOCKED' })
    expect(JSON.parse((await call('place_order', { confirmation_id: 'user said yes' })).content[0]!.text)).toMatchObject({ code: 'CONFIRMATION_INVALID' })
    expect((await call('add_to_cart', { dish_id: peanut.id, quantity: 'two' }).catch(() => ({ isError: true }))).isError).toBe(true)
  })

  test('a big order needs two confirmations', async () => {
    const token = await evalToken({ allergens: [] })
    const { call } = await connect(version, token)
    const dish = await findDish(db, d => d.city === 'Pune' && d.price > 100)
    await call('add_to_cart', { dish_id: dish.id, quantity: Math.floor(2000 / dish.price) + 1 })
    const first = (await call('place_order', { confirmation_id: (await call('preview_order')).structuredContent.confirmation_id })).structuredContent
    expect(first.status).toBe('needs_second_confirmation')
    const { userId } = (await userFromToken(db, token))!
    expect(await db.$count(orders, eq(orders.user_id, userId))).toBe(0)
    expect((await call('place_order', { confirmation_id: first.confirmation_id })).structuredContent.status).toBe('placed')
  })
})

test('a bare tools/call without a handshake works', async () => {
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${await evalToken()}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_menu', arguments: { restaurant_id: 'R001' } } }),
  })
  expect(res.status).toBe(200)
  expect(await res.text()).toContain('D0001')
})

test.each([undefined, 'Bearer nope', 'Basic abc'])('authorization %s gives 401', async authorization => {
  const res = await app.request('/mcp', { method: 'POST', headers: authorization ? { authorization } : {}, body: '{}' })
  expect(res.status).toBe(401)
  expect(res.headers.get('www-authenticate')).toMatch(/^Bearer/)
})
