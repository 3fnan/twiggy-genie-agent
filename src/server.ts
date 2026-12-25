import { google } from '@ai-sdk/google'
import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { createDb } from './db/client.ts'
import { seed } from './db/seed.ts'

const url = process.env.DATABASE_URL
if (!url && process.env.NODE_ENV === 'production') throw new Error('Set DATABASE_URL: a local file database would lose its data on every deploy.')

const db = await createDb(url || '.data')
await seed(db)
const model = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? google(process.env.GENIE_MODEL || 'gemini-3.5-flash-lite') : undefined
if (!model) console.warn('GOOGLE_GENERATIVE_AI_API_KEY is not set: the API and /mcp work, the chat does not.')
serve({ fetch: createApp(db, model).fetch, port: Number(process.env.PORT ?? 3000) }, info => console.log(`Twiggy Genie is on http://localhost:${info.port}`))
