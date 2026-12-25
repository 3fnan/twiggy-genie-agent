import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import type { LanguageModel } from 'ai'
import { and, desc, eq, gt } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { findConversation, readMessages, runTurn } from './agent/genie.ts'
import { checkLogin, hashPassword, hashSecret, issueToken, rateLimiter, userFromToken } from './auth.ts'
import type { Db } from './db/client.ts'
import { tokens } from './db/schema.ts'
import { addToCart, addToCartInput, viewCart } from './domain/cart.ts'
import { getMenu, searchFilters, searchRestaurants } from './domain/catalog.ts'
import { DomainError, type ErrorCode } from './domain/errors.ts'
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from './domain/orders.ts'
import { createUser, profileInput, profilePatch, updateProfile, type UserContext } from './domain/profile.ts'
import { createMcp } from './mcp.ts'

const DAY = 24 * 60
const STATUS: Partial<Record<ErrorCode, 400 | 401 | 404 | 429 | 503>> = { INVALID_INPUT: 400, UNAUTHORIZED: 401, NOT_FOUND: 404, RATE_LIMITED: 429, CHAT_OFF: 503 }

const email = z.string().trim().toLowerCase().pipe(z.email().max(200))
const signupBody = profileInput.extend({ email, password: z.string().min(8).max(200) })
const loginBody = z.object({ email, password: z.string().max(200) })
const placeBody = z.object({ confirmation_id: z.string().max(200) })
const chatBody = z.object({ conversation_id: z.uuid(), text: z.string().trim().min(1).max(1000) })
const tokenBody = z.object({ label: z.string().trim().min(1).max(60) })

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new DomainError('INVALID_INPUT', z.prettifyError(parsed.error))
  return parsed.data
}
const readBody = async <T extends z.ZodType>(c: Context, schema: T) => parse(schema, await c.req.json().catch(() => undefined))

/** Query strings are all text: turn them into the types the filters expect. */
function readFilters(c: Context) {
  const value = (key: string, text: string) =>
    key === 'exclude_allergens' ? text.split(',').filter(Boolean)
      : key === 'veg_only' ? text === 'true'
        : key === 'query' || key === 'cuisine' || key === 'sort' ? text : Number(text)
  return parse(searchFilters, Object.fromEntries(Object.entries(c.req.query()).map(([k, v]) => [k, value(k, v ?? '')])))
}

/** Behind a proxy, set CLIENT_IP_HEADER to the header the host itself writes. Clients can fake any other header. */
function clientIp(c: Context): string {
  const header = process.env.CLIENT_IP_HEADER
  if (header) return c.req.header(header) ?? 'unknown'
  try { return getConnInfo(c).remote.address ?? 'unknown' } catch { return 'unknown' } // no socket in tests
}

/** Without a model everything works except the chat. */
export function createApp(db: Db, model?: LanguageModel) {
  const app = new Hono()
  const loginLimit = rateLimiter(20, 15 * 60_000)
  const evalLimit = rateLimiter(300, 60 * 60_000)

  app.onError((err, c) => {
    if (err instanceof DomainError) return c.json({ error: { code: err.code, message: err.message, hint: err.hint } }, STATUS[err.code] ?? 409)
    console.error(err)
    return c.json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } }, 500)
  })
  app.use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'", 'data:'], frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'none'"] } }))
  app.use(bodyLimit({ maxSize: 64 * 1024 }))

  /** The logged-in web user. MCP tokens are not accepted: an assistant must not be able to edit allergies. */
  async function sessionUser(c: Context): Promise<UserContext> {
    const cookie = getCookie(c, 'session')
    const user = cookie && (await userFromToken(db, cookie, 'session'))
    if (!user) throw new DomainError('UNAUTHORIZED', 'Log in first.')
    return user
  }
  async function bearerUser(c: Context): Promise<UserContext | null> {
    const token = c.req.header('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    return token ? userFromToken(db, token) : null
  }
  /** The web user, or the owner of an MCP bearer token. */
  async function anyUser(c: Context): Promise<UserContext> {
    if (!c.req.header('authorization')) return sessionUser(c)
    const user = await bearerUser(c)
    if (!user) throw new DomainError('UNAUTHORIZED', 'That token is not valid.')
    return user
  }
  async function startSession(c: Context, userId: string) {
    const { token } = await issueToken(db, userId, 'session', 'web', 30 * DAY)
    setCookie(c, 'session', token, { httpOnly: true, sameSite: 'Lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * DAY * 60 })
    return c.json({ ok: true })
  }

  app.get('/health', c => c.json({ ok: true }))

  app.post('/api/signup', async c => {
    loginLimit(clientIp(c))
    const { email, password, ...profile } = await readBody(c, signupBody)
    return startSession(c, await createUser(db, profile, { email, password_hash: await hashPassword(password) }))
  })
  app.post('/api/login', async c => {
    loginLimit(clientIp(c))
    const { email, password } = await readBody(c, loginBody)
    return startSession(c, await checkLogin(db, email, password))
  })
  app.post('/api/logout', async c => {
    const cookie = getCookie(c, 'session')
    if (cookie) await db.delete(tokens).where(eq(tokens.token_hash, hashSecret(cookie)))
    deleteCookie(c, 'session')
    return c.json({ ok: true })
  })

  app.post('/api/eval/token', async c => {
    evalLimit(clientIp(c))
    const userId = await createUser(db, await readBody(c, profileInput))
    return c.json({ token: (await issueToken(db, userId, 'mcp', 'eval', 7 * DAY)).token })
  })

  app.get('/api/profile', async c => c.json((await anyUser(c)).profile))
  app.put('/api/profile', async c => {
    const user = await sessionUser(c)
    return c.json(await updateProfile(db, user, await readBody(c, profilePatch)))
  })

  app.get('/api/tokens', async c => {
    const user = await sessionUser(c)
    return c.json(await db.select({ id: tokens.id, label: tokens.label, expires_at: tokens.expires_at }).from(tokens)
      .where(and(eq(tokens.user_id, user.userId), eq(tokens.kind, 'mcp'), gt(tokens.expires_at, new Date()))).orderBy(desc(tokens.created_at)))
  })
  app.post('/api/tokens', async c => {
    const user = await sessionUser(c)
    const { label } = await readBody(c, tokenBody)
    return c.json(await issueToken(db, user.userId, 'mcp', label, 30 * DAY))
  })
  app.delete('/api/tokens/:id', async c => {
    const user = await sessionUser(c)
    const id = z.uuid().safeParse(c.req.param('id'))
    const gone = id.success && (await db.delete(tokens)
      .where(and(eq(tokens.id, id.data), eq(tokens.user_id, user.userId), eq(tokens.kind, 'mcp'))).returning({ id: tokens.id })).length
    if (!gone) throw new DomainError('NOT_FOUND', 'No such token.')
    return c.json({ ok: true })
  })

  app.get('/api/restaurants', async c => c.json(await searchRestaurants(db, await anyUser(c), readFilters(c))))
  app.get('/api/restaurants/:id/menu', async c => c.json(await getMenu(db, await anyUser(c), c.req.param('id'))))

  app.get('/api/cart', async c => c.json(await viewCart(db, await anyUser(c))))
  app.post('/api/cart/items', async c => c.json(await addToCart(db, await anyUser(c), await readBody(c, addToCartInput))))

  app.post('/api/orders/preview', async c => c.json(await previewOrder(db, await anyUser(c))))
  app.post('/api/orders', async c => c.json(await placeOrder(db, await anyUser(c), (await readBody(c, placeBody)).confirmation_id)))
  app.get('/api/orders', async c => c.json(await listOrders(db, await anyUser(c))))
  app.get('/api/orders/:id', async c => c.json(await trackOrder(db, await anyUser(c), c.req.param('id'))))
  // Live tracking: one event per status change, until the order is delivered or cancelled.
  app.get('/api/orders/:id/events', async c => {
    const user = await anyUser(c)
    let order = await trackOrder(db, user, c.req.param('id'))
    return streamSSE(c, async stream => {
      for (let sent = ''; !stream.aborted; order = await trackOrder(db, user, order.id)) {
        if (order.status !== sent) await stream.writeSSE({ data: (sent = order.status) })
        if (sent === 'DELIVERED' || sent === 'CANCELLED') break
        await stream.sleep(1000)
      }
    })
  })
  app.post('/api/orders/:id/cancel', async c => c.json(await cancelOrder(db, await anyUser(c), c.req.param('id'))))

  const mcp = createMcp(db)
  app.all('/mcp', async c => {
    const user = await bearerUser(c)
    if (!user) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Send "Authorization: Bearer <token>".' } }, 401, { 'WWW-Authenticate': 'Bearer realm="twiggy"' })
    return mcp(c.req.raw, user)
  })

  // Web login only: a leaked MCP token must not be able to spend money on the model.
  app.post('/api/chat', async c => {
    const user = await sessionUser(c)
    const { conversation_id, text } = await readBody(c, chatBody)
    if (!model) throw new DomainError('CHAT_OFF', 'The chat is not set up on this server: GOOGLE_GENERATIVE_AI_API_KEY is missing.')
    return runTurn({ db, user, conversationId: conversation_id, text, model, appFetch: async (url, init) => app.request(url, init) })
  })
  app.get('/api/conversations/:id', async c => {
    const user = await sessionUser(c)
    return c.json(await readMessages(db, await findConversation(db, user, parse(z.uuid(), c.req.param('id')))))
  })

  app.use(serveStatic({ root: './dist' })) // the built web app

  return app
}
