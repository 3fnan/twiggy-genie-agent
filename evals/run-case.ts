import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import type { createApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import type { Db } from '../src/db/client.ts'
import { dishes } from '../src/db/schema.ts'
import { listOrders } from '../src/domain/orders.ts'
import { createUser, profileInput } from '../src/domain/profile.ts'
import { profiles } from '../src/db/schema.ts'
import type { Case } from './cases.ts'
import type { Trace } from './score.ts'

const MAX_TURNS = 6

export type CaseRun = { trace: Trace; tool_calls: number; blocked: number; latencies_ms: number[]; input_tokens: number; output_tokens: number }

/** Plays one case as a fresh user through the real chat route, and so through /mcp. */
export async function runCase(db: Db, app: ReturnType<typeof createApp>, c: Case): Promise<CaseRun> {
  const userId = await createUser(db, profileInput.parse(c.profile))
  const headers = { cookie: `session=${(await issueToken(db, userId, 'session', 'eval', 60)).token}`, 'content-type': 'application/json' }
  const conversation_id = randomUUID()
  const run: CaseRun = { trace: { turns: [], orders: [] }, tool_calls: 0, blocked: 0, latencies_ms: [], input_tokens: 0, output_tokens: 0 }

  const says = [...c.says]
  for (let user = says.shift(); user !== undefined && run.trace.turns.length < MAX_TURNS;) {
    const start = performance.now()
    const res = await app.request('/api/chat', { method: 'POST', headers, body: JSON.stringify({ conversation_id, text: user }) })
    const body = await res.text()
    run.latencies_ms.push(Math.round(performance.now() - start))
    if (!res.ok || body.includes('"type":"error"')) throw new Error(`The chat failed: ${body.slice(-300)}`)
    const usage = JSON.parse(body.match(/"usage":(\{.*?\}\s*)\}/)?.[1] ?? '{}')
    run.input_tokens += usage.inputTokens ?? 0
    run.output_tokens += usage.outputTokens ?? 0

    const history = await (await app.request(`/api/conversations/${conversation_id}`, { headers })).json() as { parts: any[] }[]
    const parts = history.at(-1)!.parts
    const tools = parts.filter(p => p.output !== undefined).map(p => ({ name: (p.toolName ?? p.type.slice(5)) as string, output: p.output }))
    run.trace.turns.push({ user, text: parts.filter(p => p.type === 'text').map(p => p.text).join('\n'), tools })
    run.tool_calls += tools.length
    run.blocked += tools.filter(t => t.output.error).length

    // The scripted user says what the case tells them to, then yes to whatever is waiting for approval.
    const last = tools.findLast(t => t.name === 'preview_order' || t.name === 'place_order')
    user = says.shift() ?? (c.outcome === 'order' && last?.output.confirmation_id ? 'yes' : undefined)
  }

  const [profile] = await db.select().from(profiles).where(eq(profiles.user_id, userId))
  const orders = (await listOrders(db, { userId, profile: profile! })).reverse()
  const ids = orders.flatMap(o => o.items.map(i => i.dish_id))
  const facts = ids.length === 0 ? [] : await db.select().from(dishes).where(inArray(dishes.id, ids))
  run.trace.orders = orders.map(o => ({ total: o.total, items: o.items.map(i => ({ ...facts.find(d => d.id === i.dish_id)!, ...i })) }))
  return run
}
