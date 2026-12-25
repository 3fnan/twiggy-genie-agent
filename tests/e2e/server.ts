// The real app with an in-memory database and a scripted model, for the browser test.
import { serve } from '@hono/node-server'
import { createApp } from '../../src/app.ts'
import { findDish, testDb } from '../helpers.ts'
import { placeLatest, scriptedModel } from '../scripted-model.ts'

const db = await testDb()
const dish = await findDish(db, d => d.city === 'Pune' && d.veg_type === 'veg' && d.allergens.length === 0 && d.price < 300)
const model = scriptedModel([
  { tool: 'search_restaurants', args: { min_spice: 3, limit: 3 } },
  { tool: 'add_to_cart', args: { dish_id: dish.id, quantity: 2 } },
  { tool: 'preview_order' },
  `I picked ${dish.name} for you, two plates. Shall I place this order?`,
  placeLatest,
  'Done! Your food is on its way soon.',
])
serve({ fetch: createApp(db, model).fetch, port: 3100 })
