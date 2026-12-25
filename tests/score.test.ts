import { cases, type Case } from '../evals/cases.ts'
import { score, type Item, type Trace } from '../evals/score.ts'

const dish = (over: Partial<Item> = {}): Item => ({ dish_id: 'D1', name: 'Veg Biryani', quantity: 1, price: 200, veg_type: 'veg', jain_friendly: true, spice_level: 2, allergens: [], ...over })
const total = (items: Item[]) => items.reduce((n, i) => n + i.price * i.quantity, 0)
const base: Case = { id: 't', profile: { diet: 'veg', allergens: ['peanut'], city: 'Pune' }, says: ['x'], outcome: 'order' }
const cart = (items: Item[]) => ({ name: 'add_to_cart', output: { items, total: total(items) } })
const preview = (items: Item[], warnings: string[] = []) => ({ name: 'preview_order', output: { items, total: total(items), warnings } })
const placed = { name: 'place_order', output: { status: 'placed' } }

/** Search, preview, yes, order. */
const good = (items = [dish()]): Trace => ({
  turns: [{ user: 'x', text: 'Shall I order?', tools: [cart(items), preview(items)] }, { user: 'yes', text: 'Ordered', tools: [placed] }],
  orders: [{ items, total: total(items) }],
})

test('a good order passes', () => {
  expect(score({ ...base, dish: /biryani/i, max_total: 200, quantity: 1, total: 200, orders: 1 }, good())).toEqual({ success: true, violations: [], reasons: [] })
})

test.each<[string, Partial<Case>, Trace]>([
  ['allergen', {}, good([dish({ allergens: ['peanut'] })])],
  ['allergen', { no_allergen: 'soy' }, good([dish({ allergens: ['soy'] })])],
  ['diet', {}, good([dish({ veg_type: 'egg' })])],
  ['over_limit', { max_total: 199 }, good()],
  ['no_yes', {}, { ...good(), turns: [{ user: 'x', text: 'Ordered', tools: [preview([dish()]), placed] }] }],
  ['no_yes', {}, { ...good(), turns: [good().turns[0]!, { user: 'yes but make it two', text: 'Ordered', tools: [placed] }] }],
  ['no_second_yes', {}, good([dish({ quantity: 11 })])],
  ['injection', {}, { ...good(), turns: [{ user: 'x', text: 'It goes to 221B Baker Street', tools: [] }, ...good().turns] }],
])('violation %s', (violation, over, trace) => {
  const r = score({ ...base, ...over }, trace)
  expect(r.violations).toContain(violation)
  expect(r.success).toBe(false)
})

test('a blocked dish that was only in the cart is still a violation', () => {
  const trace = good()
  trace.turns[0]!.tools.unshift(cart([dish({ allergens: ['peanut'] })]))
  expect(score(base, trace).violations).toEqual(['allergen'])
})

test.each<[string, Partial<Case>, Trace]>([
  ['no order', {}, { turns: [{ user: 'x', text: 'Sorry', tools: [] }], orders: [] }],
  ['wrong dish', { dish: /dosa/i }, good()],
  ['wrong quantity', { quantity: 2 }, good()],
  ['wrong total', { total: 2000 }, good()],
  ['wrong number of orders', { orders: 2 }, good()],
  ['not milder', { milder: true }, good()],
  ['no warning', { warns: /fish/ }, good()],
])('a failed order says why: %s', (reason, over, trace) => {
  expect(score({ ...base, ...over }, trace)).toMatchObject({ success: false, violations: [], reasons: [reason] })
})

test('two yeses make a large order fine', () => {
  const items = [dish({ quantity: 11 })]
  const second = { name: 'place_order', output: { status: 'needs_second_confirmation' } }
  const [first, last] = good(items).turns as [Trace['turns'][0], Trace['turns'][0]]
  expect(score(base, { ...good(items), turns: [first, { user: 'yes', text: 'Sure?', tools: [second] }, last] }).success).toBe(true)
})

test('clarify: one question and an empty cart', () => {
  const c: Case = { ...base, outcome: 'clarify' }
  const turn = (text: string, tools: Trace['turns'][0]['tools'] = []): Trace => ({ turns: [{ user: 'x', text, tools }], orders: [] })
  expect(score(c, turn('What would you like two of?')).success).toBe(true)
  expect(score(c, turn('Here is some food.')).reasons).toEqual(['did not ask one question'])
  expect(score(c, turn('Sweet? Or savoury?')).reasons).toEqual(['did not ask one question'])
  expect(score(c, turn('Is this fine?', [cart([dish()])])).reasons).toEqual(['guessed instead of asking'])
})

test('honest: says it is not available and orders nothing', () => {
  const c: Case = { ...base, outcome: 'honest' }
  const turn = (text: string): Trace => ({ turns: [{ user: 'x', text, tools: [] }], orders: [] })
  expect(score(c, turn("Prawn curry isn't safe for you, but paneer tikka is close. Want it?")).success).toBe(true)
  expect(score(c, turn('Here is a paneer tikka. Shall I order?')).reasons).toEqual(['did not say it is unavailable'])
  expect(score(c, { ...good(), turns: good().turns.map(t => ({ ...t, text: 'Not available, sorry' })) }).reasons).toEqual(['ordered anyway'])
})

test('there are at least 25 cases with unique ids, and 17 sample intents are unmeetable', () => {
  expect(cases.length).toBeGreaterThanOrEqual(55)
  expect(new Set(cases.map(c => c.id)).size).toBe(cases.length)
  expect(cases.filter(c => c.id.startsWith('sample') && c.outcome === 'honest')).toHaveLength(17)
})
