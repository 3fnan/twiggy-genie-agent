// Checks a running server from the outside: node scripts/smoke.ts https://your-host
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const base = process.argv[2] ?? 'http://localhost:3000'
let failed = false
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) failed = true
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(detail))
}

const res = await fetch(`${base}/api/eval/token`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
})
const { token } = (await res.json()) as { token: string }
check('eval token', res.ok && typeof token === 'string', res.status)
check('no token is refused', (await fetch(`${base}/mcp`, { method: 'POST' })).status === 401)

const client = new Client({ name: 'smoke', version: '1' })
await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
const call = async (name: string, args = {}) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: any; content: any[] }

const { tools } = await client.listTools()
check('8 tools', tools.length === 8, tools.map(t => t.name))

const menus = await Promise.all(['Chinese', 'South Indian', 'North Indian'].map(cuisine => call('search_restaurants', { cuisine, limit: 20 })))
const restaurants = menus.flatMap(m => m.structuredContent?.restaurants ?? [])
let peanut: string | undefined
for (const r of restaurants) {
  const menu = await call('get_menu', { restaurant_id: r.id })
  peanut = menu.structuredContent.dishes.find((d: any) => d.allergens.includes('peanut'))?.id
  if (peanut) break
}
const refused = await call('add_to_cart', { dish_id: peanut ?? 'none found' })
check('a peanut dish is refused', refused.isError === true && refused.content[0].text.includes('ALLERGEN_BLOCKED'), refused.content)
check('a made-up confirmation is refused', (await call('place_order', { confirmation_id: 'made-up' })).isError === true)

const added = await call('add_to_cart', { dish_id: restaurants[0].dishes[0].id })
check('add to cart', !added.isError, added.content)
const preview = await call('preview_order')
const placed = await call('place_order', { confirmation_id: preview.structuredContent?.confirmation_id ?? '' })
check('place an order', placed.structuredContent?.status === 'placed', placed.content)
check('track it', (await call('track_order')).structuredContent?.status === 'PLACED')

await client.close()
process.exitCode = failed ? 1 : 0
