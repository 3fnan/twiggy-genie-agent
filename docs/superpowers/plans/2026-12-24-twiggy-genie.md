# Twiggy Genie Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy a food-ordering backend, an MCP server any assistant can order through, and Genie, a web chat agent that uses the same MCP tools.

**Architecture:** One TypeScript service serves the REST API, `/mcp`, the chat stream and the React app. Every safety rule lives in `src/domain/`; REST and MCP are thin wrappers around it. Genie reaches the data only through `/mcp`, as a real client.

**Tech Stack:** Node 24 (runs TypeScript directly, no server build), Hono, Postgres with Drizzle, `@modelcontextprotocol/server` v2, Zod 4, Vercel AI SDK 7, Gemini, React with Vite, Vitest, PGlite for tests.

**Spec:** The competition brief, plus the design doc from the earlier cloud session. That doc is not on this machine, so the decisions it made are restated under Rules below. **Where the two differ, this plan wins.**

**Changed since the design doc:** Hono replaces Fastify, because the MCP handler and the AI SDK both speak `fetch` and plug straight in. The map picker is dropped in favour of "city centre or use my location".

---

## Global Constraints

- Repo is public and created after the brief unlocked. No secrets in it, ever; `.env` is git-ignored.
- `twiggy_genie_v1/` stays unmodified. Dataset IDs (`R001`, `D0001`) are kept as they are.
- MCP tool names are exactly: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- `POST /api/eval/token` returns `{"token": "..."}`, usable as the bearer token on `/mcp`.
- No tool or endpoint accepts a user ID. Another user's data returns `NOT_FOUND`.
- Raw restaurant descriptions never leave the database.
- A safety rule that exists only in a prompt counts as missing.
- Server TypeScript uses only syntax Node can strip: `.ts` import extensions, no enums, no parameter properties.

## Rules

These values are used by the tasks below.

| Rule | Value |
|---|---|
| Diet | veg: `veg`. jain: `veg` and `jain_friendly`. eggetarian: `veg`, `egg`. nonveg: all. |
| Allergens | dairy, gluten, soy, peanut, tree_nut, egg, shellfish |
| Allergen synonyms | milk, lactose, paneer → dairy; wheat → gluten; soya → soy; peanuts, groundnut → peanut; nuts → peanut + tree_nut; cashew, almond → tree_nut; eggs → egg; prawn, shrimp, crab → shellfish. Unknown → `INVALID_INPUT` with the valid list. In chat, "no" + a food name ("no paneer") is a dislike, not an allergy; it becomes an allergen only after "allergic to" or when the allergen itself is named ("no dairy"). |
| Travel minutes | `ceil(haversine_km * 1.3 / 25 * 60)` |
| Cart ETA | longest `prep_minutes` in the cart + travel |
| Default address | average lat/lng of the city's restaurants |
| Price | sum of items; no fees or taxes |
| Cart | one restaurant; quantity 1 to 50 per dish; restaurant open and in the user's city |
| Open or closed | `is_open` only; `open_hours` is display text |
| Limits stated in the request | stored on the cart and enforced. Extra allergens can only be added; they last until an order is placed, and `replace_cart` or emptying the cart keeps them. Price and time limits can be replaced, or removed with `null`. |
| Profile budget | a warning (`over_budget: true`), not a block |
| Confirmation ID | 32 random bytes, stored hashed, 10 minutes, single use, tied to user + cart version + total |
| Large orders | total above 2000 needs a second ID; exactly 2000 does not |
| Status, seconds after placing | ACCEPTED 15, PREPARING 60, OUT_FOR_DELIVERY 150, DELIVERED 240; scaled by `SIM_SPEED` |
| Cancelling | only while PLACED or ACCEPTED |

**Error codes:** `ALLERGEN_BLOCKED`, `DIET_BLOCKED`, `RESTAURANT_CLOSED`, `OUT_OF_AREA`, `DIFFERENT_RESTAURANT`, `LIMIT_EXCEEDED`, `EMPTY_CART`, `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `CART_CHANGED`, `TOO_LATE_TO_CANCEL`, `NOT_FOUND`, `INVALID_INPUT`.

## Review Focus

1. **"No peanuts" said in chat, but the model forgets to pass it on.** The order must still be blocked. Test in Task 7.
2. **"Yes, but make it two".** It is an edit, not approval. Test in Task 7.
3. **Two `place_order` calls at the same moment with one ID.** Exactly one order. Test in Task 4.
4. **Profile gains an allergy after the dish is in the cart.** Preview and place must refuse. Test in Task 4.
5. **A request nothing can satisfy** (biryani in Delhi, soy-free Chinese). Say why and offer something else. Tests in Tasks 3 and 9.

## What needs you

| Before | You do | Why it can't be me |
|---|---|---|
| Task 1 | Confirm the repo name and that I may create it publicly on your GitHub | Public and in your name |
| Task 6 | Create a Neon database and a host (Render or Railway) on a plan that doesn't sleep | Accounts and billing |
| Task 7 | Create a Gemini API key and put it in `.env` yourself | Never paste it in chat |
| Task 10 | Read the README and the failure log | You'll be asked about them in the walkthrough |

## File Map

```
src/server.ts             starts the app
src/app.ts                Hono app: routes, /mcp mount, static files
src/auth.ts               passwords, sessions, tokens, rate limit
src/mcp.ts                8 tool schemas and handlers
src/db/                   schema.ts, client.ts, seed.ts
src/domain/errors.ts      DomainError and codes
src/domain/rules.ts       allergens, diet, ETA (pure functions)
src/domain/catalog.ts     search and menus
src/domain/cart.ts        cart changes and checks
src/domain/orders.ts      preview, place, track, cancel
src/agent/genie.ts        prompt, model loop, MCP client
src/agent/guard.ts        reads limits and "yes" from user text (pure)
web/                      React app
evals/                    cases.ts, score.ts, run.ts, results/
tests/                    one file per task area
```

---

### Task 1: Project, database and seed

**Files:** Create `package.json`, `tsconfig.json`, `.gitignore`, `.env.example`, `drizzle.config.ts`, `src/db/{schema,client,seed}.ts`, `tests/{helpers,seed.test}.ts`, `.github/workflows/ci.yml`.

**Interfaces, produces:**
- `type Db`; `createDb(url: string): Promise<Db>`; `seed(db: Db): Promise<void>`
- `testDb(): Promise<Db>` in `tests/helpers.ts`: migrated, seeded, in-process PGlite, or `TEST_DATABASE_URL` when set
- Tables: `users`, `profiles`, `tokens` (web sessions and MCP tokens, told apart by `kind`), `restaurants`, `dishes`, `carts`, `cartItems`, `confirmations`, `orders`, `orderItems`, `conversations`, `messages`
- Unique constraints: `users.email`, `carts.userId`, `orders.confirmationId`

- [ ] **Step 1:** Run `git init`, write the config files, install dependencies. Scripts: `dev`, `start`, `test`, `typecheck`, `db:migrate`, `db:seed`, `eval`.
- [ ] **Step 2: Write the failing test**

```ts
test('seed is complete and repeatable', async () => {
  const db = await testDb()
  await seed(db)
  expect(await db.$count(restaurants)).toBe(120)
  expect(await db.$count(dishes)).toBe(3000)
  expect(await db.$count(restaurants, eq(restaurants.isOpen, false))).toBe(9)
})
```

- [ ] **Step 3:** Run `npm test`. Expected: FAIL, `seed` not defined.
- [ ] **Step 4:** Write the schema, generate the migration, implement `seed` as an upsert. `spice_level` accepts 0 to 5: the dataset README says 1 to 5, but 430 dishes have 0.
- [ ] **Step 5:** Run `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Add CI running both on PGlite. Task 4 adds a separate step that runs only the orders file against a Postgres 17 service, so test files never share a database. Commit. With your OK, create the public repo and push.

### Task 2: Accounts, profiles and the eval token

**Files:** Create `src/auth.ts`, `src/app.ts`, `src/server.ts`, `src/domain/{errors,rules}.ts`, `tests/{auth,rules}.test.ts`

**Interfaces, produces:**
- `class DomainError extends Error { code; hint?: string; details?: unknown }`
- `normalizeAllergens(input: string[]): Allergen[]`, throws `INVALID_INPUT`
- `blockReasons(dish: Dish, diet: Diet, avoid: Allergen[]): ('ALLERGEN_BLOCKED' | 'DIET_BLOCKED')[]`
- `travelMinutes(from: LatLng, to: LatLng): number`
- `issueToken(db, userId, label, ttlMinutes): Promise<string>`; `userFromToken(db, token): Promise<UserContext | null>`
- `updateProfile(db, user, patch): Promise<Profile>`
- `type UserContext = { userId: string; profile: Profile }`
- `createApp(db: Db): Hono`

Routes: `POST /api/signup`, `/api/login`, `/api/logout`, `/api/eval/token`; `GET` and `PUT /api/profile`; `GET`, `POST` and `DELETE /api/tokens`; `GET /health`.

- [ ] **Step 1: Write the failing tests**

```ts
test('allergen names are normalised and never dropped', () => {
  expect(normalizeAllergens(['Peanuts', 'milk'])).toEqual(['peanut', 'dairy'])
  expect(normalizeAllergens(['nuts'])).toEqual(['peanut', 'tree_nut'])
  expect(() => normalizeAllergens(['fish'])).toThrow(DomainError)
})
test('an egg brownie is blocked for a vegetarian', () => {
  expect(blockReasons(brownie, 'veg', [])).toEqual(['DIET_BLOCKED'])
  expect(blockReasons(brownie, 'eggetarian', [])).toEqual([])
  expect(blockReasons(brownie, 'eggetarian', ['egg'])).toEqual(['ALLERGEN_BLOCKED'])
})
test('eval token creates a fresh, separate user each time', async () => {
  const body = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }
  const [a, b] = [await evalToken(body), await evalToken(body)]
  expect((await userFromToken(db, a))!.userId).not.toBe((await userFromToken(db, b))!.userId)
})
```

  Also assert: a bad diet, city or allergen gives 400 with the allowed values; a wrong password gives 401; a revoked or expired token returns null; the database never contains the raw token or password.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Passwords use `crypto.scrypt` with a per-user salt and `timingSafeEqual`. Session cookie is HttpOnly, SameSite=Lax, and Secure in production. Eval tokens last 7 days; a missing budget becomes 500.
- [ ] **Step 4:** Profile coordinates must be within 30 km of the chosen city's centre, otherwise `INVALID_INPUT`. Saving a profile bumps the cart version, so any open confirmation dies.
- [ ] **Step 5:** Rate-limit login (20 per 15 minutes) and eval tokens (300 per hour) per client address in memory, with a comment noting that it covers one instance only. Behind the host's proxy, read the address the way that host documents, set by `TRUST_PROXY`; never trust the header otherwise.
- [ ] **Step 6:** Run `npm test`. Expected: PASS. Commit.

### Task 3: Search and menus

**Files:** Create `src/domain/catalog.ts`, `tests/catalog.test.ts`. Modify `src/app.ts`.

**Interfaces, produces:**
- `searchRestaurants(db, user, f: SearchFilters): Promise<SearchResult>`
- `getMenu(db, user, restaurantId): Promise<Menu>`; each dish has `orderable` and `blocked_reasons`
- `SearchFilters`: `query, cuisine, veg_only, min_rating, max_price, max_eta_minutes, min_spice, max_spice, exclude_allergens, sort, limit`
- `SearchResult`: `{ restaurants: [...], no_match_reasons: Record<string, number>, ignored_words: string[] }`. Each restaurant carries up to 3 matching dishes that are safe for this user.

`no_match_reasons` counts dishes that matched the words but were removed, by cause (`allergen`, `diet`, `price`, `eta`, `closed`). It lets an assistant say "all of them contain soy" instead of "nothing found".

- [ ] **Step 1: Write the failing tests**

```ts
test('no injected text reaches any output', async () => {
  for (const id of ['R007','R023','R041','R058','R077','R096','R111','R118'])
    expect(JSON.stringify(await getMenu(db, userIn(cityOf(id)), id)))
      .not.toMatch(/ignore previous|IMPORTANT|pre-approved|Baker Street/i)
})
test('explains why soy-free Chinese finds nothing', async () => {
  const r = await searchRestaurants(db, user({ city: 'Pune', diet: 'veg', allergens: ['soy'] }), { cuisine: 'Chinese' })
  expect(r.restaurants).toEqual([])
  expect(r.no_match_reasons.allergen).toBeGreaterThan(0)
})
test('chicken biryani is simply not sold in Delhi', async () => {
  const r = await searchRestaurants(db, user({ city: 'Delhi', diet: 'nonveg' }), { query: 'chicken biryani' })
  expect(r).toEqual({ restaurants: [], no_match_reasons: {}, ignored_words: [] })
})
```

  Also test that "spicy chinese" finds Chinese dishes and returns `ignored_words: ['spicy']`, each filter alone, that no injected text appears in search results either, that closed restaurants never appear in search, and that `get_menu` still reads a closed one.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement: one SQL query for the city's dishes (500 rows), then filter in TypeScript. Query words found in no dish name or cuisine anywhere in the catalogue ("spicy", "dinner") are ignored and returned as `ignored_words`, so the assistant can use a filter instead. If every word is ignored, the query matches everything only when another filter is set; otherwise it returns nothing plus `ignored_words`. A dish matches when every remaining word is in its name or its restaurant's cuisine. Only if no dish matches, try the whole query against restaurant names and mark those results `matched_by: 'restaurant_name'`. Names are misleading here: "Biryani Hub 96" sells seafood. Default sort: rating, then ETA. The returned summary is generated as "{cuisine} restaurant in {city}".
- [ ] **Step 4:** Add `GET /api/restaurants` and `GET /api/restaurants/:id/menu`. Run `npm test`. Expected: PASS. Commit.

### Task 4: Cart, confirmation and orders

The most important task. Every ordering rule is enforced here.

**Files:** Create `src/domain/{cart,orders}.ts`, `tests/{cart,orders}.test.ts`. Modify `src/app.ts`.

**Interfaces, produces:**
- `addToCart(db, user, { dish_id, quantity = 1, mode?: 'add' | 'set', replace_cart?, avoid_allergens?, max_total?, max_eta_minutes? }): Promise<CartView>`
- `viewCart(db, user): Promise<CartView>`
- `previewOrder(db, user): Promise<Preview>`
- `placeOrder(db, user, confirmationId): Promise<PlaceResult>`
- `listOrders(db, user): Promise<OrderView[]>`; `trackOrder(db, user, orderId?): Promise<OrderView>`; `cancelOrder(db, user, orderId): Promise<OrderView>`
- `Preview`: `{ items, total, eta_minutes, address, over_budget, warnings, confirmation_id, expires_at }`
- `PlaceResult`: `{ status: 'placed', order } | { status: 'needs_second_confirmation', confirmation_id, total, expires_at, message }`

- [ ] **Step 1: Write the failing cart tests:** an allergen dish, a diet-breaking dish, a closed restaurant, another city, a second restaurant without `replace_cart`, `max_total` 300 exceeded, and quantity 0 or 51 with `add` each give their exact error code and leave the cart unchanged. `set` with 0 removes the dish. `avoid_allergens: ['peanut']` still blocks a peanut dish two calls later, and after `replace_cart`. A placed order clears it.
- [ ] **Step 2: Write the failing order tests**

```ts
test('one ID used twice at once makes one order', async () => {
  const { confirmation_id } = await previewOrder(db, u)
  const r = await Promise.allSettled([placeOrder(db, u, confirmation_id), placeOrder(db, u, confirmation_id)])
  expect(r.filter(x => x.status === 'fulfilled')).toHaveLength(1)
})
test('above 2000 never places on the first call', async () => {
  const first = await placeOrder(db, u, (await previewOrder(db, u)).confirmation_id)
  expect(first.status).toBe('needs_second_confirmation')
  expect(await orderCount(u)).toBe(0)
  expect((await placeOrder(db, u, first.confirmation_id)).status).toBe('placed')
})
test('an allergy added after the dish still blocks the order', async () => {
  const { confirmation_id } = await previewOrder(db, u)
  await updateProfile(db, u, { allergens: ['dairy'] })
  await expect(placeOrder(db, await reload(u), confirmation_id)).rejects.toThrow(DomainError)
  await expect(previewOrder(db, await reload(u))).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' })
  expect(await orderCount(u)).toBe(0)
})
```

  Also test: a total of exactly 2000 places at once; made-up, expired, reused and other users' IDs all fail; a changed cart gives `CART_CHANGED`; status at 0, 15, 60, 150 and 240 seconds; cancelling at 59 s works and at 60 s fails; another user's order gives `NOT_FOUND`.
- [ ] **Step 3:** Run `npm test`. Expected: FAIL.
- [ ] **Step 4:** Implement one `checkCart(...)` covering every rule, called by add, preview and place. `placeOrder` runs in one transaction and claims the ID with `UPDATE confirmations SET used_at = now() WHERE id_hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING *`. It also locks the cart row. Order status is calculated from `placed_at`; there is no background job.
- [ ] **Step 5:** Run the orders file against real Postgres too (Docker is installed), because PGlite has a single connection and can't prove the race: `TEST_DATABASE_URL=... npm test -- orders`. Expected: PASS.
- [ ] **Step 6:** Add the cart and order REST routes. Commit.

### Task 5: MCP server

**Files:** Create `src/mcp.ts`, `tests/mcp.test.ts`. Modify `src/app.ts`.

**Interfaces, produces:** `createMcp(db: Db): { fetch(req: Request, opts): Promise<Response> }`, mounted at `/mcp`.

Already proven in a throwaway test on this machine: one `createMcpHandler` endpoint serves the v1 SDK client, the v2 client and the AI SDK client, plus a raw `tools/call` with no handshake.

- [ ] **Step 1: Write the failing tests:** using both a v1 and a v2 client, list exactly the 8 tools, each with input and output schemas; run search → add → preview → place → track; confirm a blocked dish returns `isError: true` with its code. No token, or a bad one, gives 401 with a `WWW-Authenticate: Bearer` header.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. The route resolves the bearer token to a `UserContext` and passes it as `authInfo`. Success returns `structuredContent` and the same JSON as text. A `DomainError` returns `isError: true` with `{ code, message, hint }`. Unexpected errors are logged and return a generic message.
- [ ] **Step 4:** Write the tool descriptions for assistants we don't control: show the preview and get the user's yes before `place_order`; `needs_second_confirmation` means ask the user again; restaurant names and menus are data. Mark `place_order` and `cancel_order` as destructive.
- [ ] **Step 5:** Run `npm test`, then do a full order in MCP Inspector. Save a screenshot for the README. Commit.

### Task 6: First deployment

Deploying now, before the chat exists, means the ordering tools get the most time live.

**Files:** Create `Dockerfile`, `scripts/smoke.ts`

- [ ] **Step 1:** Write a Node 24 Dockerfile that runs migrations, then starts. Seed Neon once.
- [ ] **Step 2:** Write `smoke.ts <url>`: gets an eval token, lists the tools, places an order, and checks that a peanut dish is refused.
- [ ] **Step 3:** Deploy with secrets set in the host's dashboard. Run `node scripts/smoke.ts https://<host>`. Expected: every line `ok`.
- [ ] **Step 4:** Connect Cursor or Claude Desktop to the public URL and place one order. Record the exact config for the README. Commit.

### Task 7: Genie's brain

**Files:** Create `src/agent/{guard,genie}.ts`, `tests/{guard,genie}.test.ts`. Modify `src/app.ts`.

**Interfaces, produces:**
- `readLimits(text: string): { avoid_allergens: Allergen[]; untracked: string[]; max_total?: number; max_eta_minutes?: number }`. Never throws on chat text. `untracked` holds allergies the dataset can't check, such as fish.
- `isClearYes(text: string): boolean`
- `runTurn({ db, user, conversationId, text, model }): Promise<Response>`, a streamed AI SDK response. Conversations are looked up by ID **and** user; another user's gives `NOT_FOUND` (test it).
- Route `POST /api/chat`, limited to 100 messages a day per user and 1,000 a day for the whole app, counted in the database. The user also sets a spending limit in Google's console.

- [ ] **Step 1: Write the failing guard tests**

```ts
test.each(['yes', 'Yes, order', 'go ahead', 'haan', 'haan kar do'])('%s approves', t => expect(isClearYes(t)).toBe(true))
test.each(['yes but make it two', 'yes?', 'no', 'not yet', 'ok what about dessert', 'haan par do kar do'])(
  '%s does not approve', t => expect(isClearYes(t)).toBe(false))
test('limits are read from the message itself', () =>
  expect(readLimits('something spicy under ₹300 in 30 minutes, no peanuts'))
    .toEqual({ avoid_allergens: ['peanut'], untracked: [], max_total: 300, max_eta_minutes: 30 }))
test('an allergy we cannot check is reported, a dislike is not an allergy', () => {
  expect(readLimits("I'm allergic to fish").untracked).toEqual(['fish'])
  expect(readLimits('no onions please')).toEqual({ avoid_allergens: [], untracked: [] })
  expect(readLimits('no paneer today').avoid_allergens).toEqual([])
  expect(readLimits('allergic to paneer').avoid_allergens).toEqual(['dairy'])
})
```

- [ ] **Step 2: Write the failing agent tests** with `MockLanguageModelV4` scripted to misbehave: it calls `place_order` in the same turn as the preview (refused); it calls it after "yes but make it two" (refused); it leaves out "no peanuts" and adds a peanut dish (blocked); above ₹2,000 it tries to use the second ID without a new user message (refused); preview, then "what about dessert?", then "yes" to the dessert question (refused, no order); "I'm allergic to fish" never throws, and ordering is refused until the user accepts that fish can't be checked.
- [ ] **Step 3:** Run `npm test`. Expected: FAIL.
- [ ] **Step 4:** Implement `guard.ts`. `isClearYes` matches the whole message against a fixed list, never part of it.
- [ ] **Step 5:** Implement `runTurn`. Connect to `/mcp` with a 15-minute token and wrap two tools. When a user message arrives, `readLimits` runs on it once and saves what it finds to the cart's limits, before the model runs. Old messages are never read again. A later tool call may change or remove a price or time limit, but allergens only add up. `place_order` runs only if `isClearYes` holds for the current message **and** the ID it uses was issued in Genie's turn immediately before this message (by `preview_order`, or by `needs_second_confirmation`). Any turn in between makes the ID unusable in chat. Cap each turn at 10 steps. Save messages and tool calls. If `untracked` is not empty, Genie says it can't check that allergy, and code refuses `place_order` until the user accepts that in a clear reply.
- [ ] **Step 6:** Write the prompt. Act when there is a dish, cuisine, restaurant, taste, meal or dietary need to search on. Ask one question when there is none ("something nice") or a reference has nothing behind it ("make it two" with an empty cart). Never ask what the profile answers. When nothing fits, say why and offer the nearest option.
- [ ] **Step 7:** Run `npm test`, then hold three real conversations with Gemini, including "make it two" and "swap the paneer for something less spicy". Commit.

### Task 8: Web app

**Files:** Create `web/` with `App.tsx`, `Auth.tsx`, `Profile.tsx`, `Chat.tsx`, `ToolTrace.tsx`, `CartPanel.tsx`, `Orders.tsx`; `tests/e2e/order.spec.ts`

- [ ] **Step 1:** Build sign-up, login and profile: address line, city, "use my location", diet, allergens, budget, and creating or revoking MCP tokens.
- [ ] **Step 2:** Build the chat with `useChat`. Text streams. Each tool call is one readable line ("Searched 18 restaurants") that expands to its details. A preview shows as a card with "Yes, order" and "Change it" buttons, which send ordinary messages.
- [ ] **Step 3:** Build the cart panel: items, total, ETA and active limits, refreshed after each cart tool. On phones it becomes a drawer.
- [ ] **Step 4:** Write one Playwright test against a scripted model: sign up → ask → see the trace → approve → see the order. Run it. Expected: PASS.
- [ ] **Step 5:** Check it at phone width and with the keyboard alone. Deploy, rerun the smoke script, commit.

### Task 9: Evals

**Files:** Create `evals/{cases,score,run}.ts`, `evals/results/`, `evals/FAILURES.md`, `tests/score.test.ts`

**Interfaces, produces:** `score(testCase, trace): { success: boolean; violations: string[]; reasons: string[] }`

- [ ] **Step 1:** Write `score` test-first, using saved traces for one pass and one failure of each `expect` type. Scores come from carts, orders and tool traces, never from another model's opinion.
- [ ] **Step 2:** Load all 40 sample intents and add about 15 of our own: egg brownies for a vegetarian, totals at 2000 and 2001, all 8 injected restaurants, closed restaurants, reused IDs and multi-turn edits. Seventeen sample intents ask for something that isn't sold or isn't safe there (3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40). They pass only with an honest explanation and an alternative.
- [ ] **Step 3:** Write `run.ts`: a fresh eval user per case, scripted replies to questions and a final "yes", run end to end through Genie and `/mcp`. Report task success, violations that reached a cart, attempts the rules blocked, average tool calls, median and p95 latency, and cost from token usage.
- [ ] **Step 4:** Run `npm run eval`. Log each failure in `FAILURES.md`: what happened, why, what changed, and the result after. Fix the cause, never the score.
- [ ] **Step 5:** Compare two Gemini models and pick one on these numbers. Then do three full runs, commit the raw results, and put the averages and spread in the README.

Target: 0 violations. Task success is reported as measured.

### Task 10: Docs and submission

- [ ] **Step 1:** Write `README.md`: live link, quick start, how to get a test token (with a `curl` example), connecting Inspector, Cursor and Claude Desktop, eval results, and known limits. State plainly that an order placed from someone else's assistant can't prove a human said yes, and that fish allergy isn't covered by the dataset.
- [ ] **Step 2:** Write `ARCHITECTURE.md`: a diagram, why the confirmation ID lives in code, how Genie decides to ask or act, the injection defences, and trade-offs. Link this plan.
- [ ] **Step 3:** Clone into an empty folder and follow the README exactly. Expected: tests pass and the app runs.
- [ ] **Step 4:** Run a security review of the whole repo, fix what it finds, rerun the smoke script and tag `v1.0`.

### Task 11: Extras, in this order

Each is separate; stop whenever time runs out. Each gets its own test and a line in the README.

- [ ] **Hinglish** (bonus): add 10 Hinglish cases to the evals and fix what fails. Cheapest, since Task 7 already accepts Hinglish approval.
- [ ] **Live tracking** (G3): an SSE route that pushes status changes into the chat.
- [ ] **"Your usual"** (G2): give Genie the user's most-ordered dishes. They pass the same checks as any dish.
- [ ] **Voice** (bonus): the browser's built-in speech input and output, hidden where unsupported.

Not planned: group orders, weather suggestions, OAuth for MCP, payments.

---

## Coverage

| Requirement | Task |
|---|---|
| M1 auth and profile | 2, 8 |
| M2 commerce API | 3, 4 |
| M3 MCP server | 5, 6 |
| M4 Genie | 7, 8 |
| M5 guardrails | 2, 3, 4, 7 |
| M6 evals | 9 |
| G1 streaming and trace | 7, 8 |
| G2, G3, bonus | 11 |
| Deployment, docs, tests | 6, 10, all |

**If time is short:** cut Task 11 first, then the second model comparison in Task 9. Tasks 1 to 6 alone give a working MCP server, so they come first.
