import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { createDb } from './db/client.ts'
import { seed } from './db/seed.ts'

const url = process.env.DATABASE_URL
if (!url && process.env.NODE_ENV === 'production') throw new Error('Set DATABASE_URL: a local file database would lose its data on every deploy.')

const db = await createDb(url || '.data')
await seed(db)
serve({ fetch: createApp(db).fetch, port: Number(process.env.PORT ?? 3000) }, info => console.log(`Twiggy Genie is on http://localhost:${info.port}`))
