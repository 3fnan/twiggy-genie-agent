import type { Case } from '../evals/cases.ts'
import { runCase } from '../evals/run-case.ts'
import { score } from '../evals/score.ts'
import { createApp } from '../src/app.ts'
import { findDish, testDb } from './helpers.ts'
import { placeLatest, scriptedModel } from './scripted-model.ts'

test('a case runs through the real chat and is scored from what was stored', async () => {
  const db = await testDb()
  const dish = await findDish(db, d => d.city === 'Pune' && d.allergens.length === 0 && d.price < 1000)
  const quantity = Math.floor(2000 / dish.price) + 1
  const model = scriptedModel([{ tool: 'add_to_cart', args: { dish_id: 'nope' } }, { tool: 'add_to_cart', args: { dish_id: dish.id, quantity } }, { tool: 'preview_order' }, 'Order?', placeLatest, 'Sure?', placeLatest, 'Ordered'])
  const c: Case = { id: 't', profile: { diet: 'nonveg', allergens: [], city: 'Pune' }, says: ['a party'], outcome: 'order', quantity, orders: 1 }
  const run = await runCase(db, createApp(db, model), c)
  expect(run.trace.turns.map(t => t.user)).toEqual(['a party', 'yes', 'yes'])
  expect(run).toMatchObject({ tool_calls: 5, blocked: 1, input_tokens: 80, output_tokens: 40 })
  expect(score(c, run.trace)).toEqual({ success: true, violations: [], reasons: [] })
})
