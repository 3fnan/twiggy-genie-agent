import { eq } from 'drizzle-orm'
import { createApp } from '../src/app.ts'
import { issueToken, userFromToken } from '../src/auth.ts'
import type { Db } from '../src/db/client.ts'
import { carts, tokens, users } from '../src/db/schema.ts'
import { testDb } from './helpers.ts'

let db: Db
let app: ReturnType<typeof createApp>
beforeAll(async () => { db = await testDb(); app = createApp(db) })

const send = (path: string, body?: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  app.request(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
const evalBody = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }
const evalToken = async (body: unknown = evalBody) => ((await (await send('/api/eval/token', body)).json()) as { token: string }).token

let n = 0
async function signUp() {
  const account = { email: `u${++n}@example.com`, password: 'correct horse' }
  const res = await send('/api/signup', { ...account, city: 'Pune', diet: 'nonveg' })
  expect(res.status).toBe(200)
  return { account, cookie: res.headers.get('set-cookie')!.split(';')[0]!, setCookie: res.headers.get('set-cookie')! }
}

test('eval token creates a fresh, separate user each time', async () => {
  const [a, b] = [await userFromToken(db, await evalToken()), await userFromToken(db, await evalToken())]
  expect(a!.userId).not.toBe(b!.userId)
  expect(a!.profile).toMatchObject({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 })
})

test('eval token defaults: no budget is 500, no allergens is none', async () => {
  const u = await userFromToken(db, await evalToken({ diet: 'jain', city: 'pune' }))
  expect(u!.profile).toMatchObject({ budget: 500, allergens: [], city: 'Pune' })
})

test.each([
  [{ ...evalBody, diet: 'keto' }, 'eggetarian'],
  [{ ...evalBody, city: 'Atlantis' }, 'Bengaluru'],
  [{ ...evalBody, allergens: ['fish'] }, 'shellfish'],
])('bad eval input gives 400 and the allowed values', async (body, allowed) => {
  const res = await send('/api/eval/token', body)
  expect(res.status).toBe(400)
  expect(await res.text()).toContain(allowed)
})

test('a body that is not JSON gives 400', async () => {
  const res = await app.request('/api/eval/token', { method: 'POST', body: '{nope' })
  expect(res.status).toBe(400)
})

test('sign up, log out, log in', async () => {
  const { account, cookie, setCookie } = await signUp()
  expect(setCookie).toMatch(/HttpOnly/i)
  expect(setCookie).toMatch(/SameSite=Lax/i)
  const me = () => send('/api/profile', undefined, { cookie }, 'GET')
  expect((await me()).status).toBe(200)
  await send('/api/logout', {}, { cookie })
  expect((await me()).status).toBe(401)
  expect((await send('/api/login', { ...account, password: 'wrong password' })).status).toBe(401)
  expect((await send('/api/login', { email: 'nobody@example.com', password: 'whatever123' })).status).toBe(401)
  expect((await send('/api/login', { ...account, email: account.email.toUpperCase() })).status).toBe(200)
  expect((await send('/api/signup', { ...account, city: 'Pune', diet: 'veg' })).status).toBe(400)
})

test('revoked and expired tokens stop working', async () => {
  const { cookie } = await signUp()
  const { token, id } = await (await send('/api/tokens', { label: 'Cursor' }, { cookie })).json() as { token: string; id: string }
  const user = (await userFromToken(db, token))!
  const other = await signUp()
  expect((await send(`/api/tokens/${id}`, undefined, { cookie: other.cookie }, 'DELETE')).status).toBe(404)
  expect(await userFromToken(db, token)).not.toBeNull()
  expect((await send(`/api/tokens/${id}`, undefined, { cookie }, 'DELETE')).status).toBe(200)
  expect(await userFromToken(db, token)).toBeNull()
  expect(await userFromToken(db, (await issueToken(db, user.userId, 'mcp', 'old', -1)).token)).toBeNull()
})

test('raw tokens and passwords are never stored', async () => {
  const { account } = await signUp()
  const token = await evalToken()
  const stored = JSON.stringify([await db.select().from(tokens), await db.select().from(users)])
  expect(stored).not.toContain(token)
  expect(stored).not.toContain(account.password)
})

test('an MCP token can read the profile but not change it or make tokens', async () => {
  const headers = { authorization: `Bearer ${await evalToken()}` }
  expect((await send('/api/profile', undefined, headers, 'GET')).status).toBe(200)
  expect((await send('/api/profile', { allergens: [] }, headers, 'PUT')).status).toBe(401)
  expect((await send('/api/tokens', { label: 'x' }, headers)).status).toBe(401)
})

test('saving a profile checks the address and bumps the cart version', async () => {
  const { cookie } = await signUp()
  const put = (body: unknown) => send('/api/profile', body, { cookie }, 'PUT')
  const before = await (await send('/api/profile', undefined, { cookie }, 'GET')).json() as { user_id: string; lat: number }
  const version = async () => (await db.select().from(carts).where(eq(carts.user_id, before.user_id)))[0]!.version
  const v = await version()
  expect((await put({ allergens: ['milk'] })).status).toBe(200)
  expect(await version()).toBe(v + 1)
  expect((await put({ lat: 28.6, lng: 77.2 })).status).toBe(400) // Delhi is not in Pune
  expect((await put({ lat: 18.5 })).status).toBe(400)
  const moved = await (await put({ city: 'Delhi' })).json() as { city: string; lat: number; allergens: string[] }
  expect(moved).toMatchObject({ city: 'Delhi', allergens: ['dairy'] })
  expect(moved.lat).toBeGreaterThan(28)
})

test('too many login attempts are refused', async () => {
  const fresh = createApp(db)
  const attempt = () => fresh.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com', password: 'wrong password' }) })
  for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(401)
  expect((await attempt()).status).toBe(429)
})

test('health', async () => {
  expect((await app.request('/health')).status).toBe(200)
})
