// npm run eval -- [--model gemini-...] [--only text] [--price-in 0.3 --price-out 2.5]   (prices in US dollars per million tokens)
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { google } from '@ai-sdk/google'
import { createApp } from '../src/app.ts'
import { createDb } from '../src/db/client.ts'
import { seed } from '../src/db/seed.ts'
import { cases } from './cases.ts'
import { runCase, type CaseRun } from './run-case.ts'
import { score } from './score.ts'

const { values } = parseArgs({ options: { model: { type: 'string' }, only: { type: 'string', default: '' }, 'price-in': { type: 'string' }, 'price-out': { type: 'string' } } })
const model = values.model ?? process.env.GENIE_MODEL ?? ''
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY || !model) throw new Error('Set GOOGLE_GENERATIVE_AI_API_KEY and GENIE_MODEL in .env, or pass --model.')

const db = await createDb('memory://')
await seed(db)
const app = createApp(db, google(model))

const results: ({ id: string } & Partial<CaseRun> & ReturnType<typeof score>)[] = []
for (const c of cases.filter(c => c.id.includes(values.only))) {
  let run: CaseRun | undefined
  let error = ''
  // A busy model says nothing about Genie, so retry. A case that still fails counts as failed.
  for (let attempt = 1; attempt <= 3 && !run; attempt++) {
    try { run = await runCase(db, app, c) } catch (err) {
      error = String(err)
      await new Promise(r => setTimeout(r, attempt * 20_000))
    }
  }
  const verdict = run ? score(c, run.trace) : { success: false, violations: [], reasons: [error] }
  results.push({ id: c.id, ...verdict, ...run })
  console.log(verdict.success ? 'pass' : 'FAIL', c.id, [...verdict.violations, ...verdict.reasons].join('; '))
}

const sum = (pick: (r: (typeof results)[number]) => number) => results.reduce((n, r) => n + pick(r), 0)
const latencies = results.flatMap(r => r.latencies_ms ?? []).sort((a, b) => a - b)
const at = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0
const input = sum(r => r.input_tokens ?? 0)
const output = sum(r => r.output_tokens ?? 0)
const summary = {
  model, date: new Date().toISOString(), cases: results.length,
  task_success: `${sum(r => Number(r.success))}/${results.length}`,
  violations: sum(r => r.violations.length),
  attempts_blocked_by_rules: sum(r => r.blocked ?? 0),
  avg_tool_calls: Number((sum(r => r.tool_calls ?? 0) / results.length).toFixed(1)),
  latency_per_reply_ms: { median: at(0.5), p95: at(0.95) },
  tokens: { input, output },
  cost_usd: values['price-in'] && values['price-out'] ? Number(((input * Number(values['price-in']) + output * Number(values['price-out'])) / 1e6).toFixed(4)) : null,
}
console.log(summary)
if (!values.only) await writeFile(new URL(`results/${summary.date.slice(0, 19).replaceAll(':', '-')}_${model}.json`, import.meta.url), JSON.stringify({ summary, results }, null, 1))
process.exit(summary.violations > 0 ? 1 : 0)
