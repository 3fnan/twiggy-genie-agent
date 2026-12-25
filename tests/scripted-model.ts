import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

export type Step = string | { tool: string; args?: object }
/** One model step: text, or one tool call. May look at the prompt so far, for example to copy a confirmation id. */
export type Script = (Step | ((prompt: string) => Step))[]

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } }
let calls = 0

/** A model that plays the script step by step, across turns. Afterwards it just says "Done." */
export function scriptedModel(script: Script) {
  const steps = [...script]
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const next = steps.shift() ?? 'Done.'
      const step = typeof next === 'function' ? next(JSON.stringify(prompt)) : next
      const id = `s${++calls}`
      const chunks: any[] = typeof step === 'string'
        ? [{ type: 'text-start', id }, { type: 'text-delta', id, delta: step }, { type: 'text-end', id }]
        : [{ type: 'tool-call', toolCallId: id, toolName: step.tool, input: JSON.stringify(step.args ?? {}) }]
      chunks.push({ type: 'finish', finishReason: { unified: typeof step === 'string' ? 'stop' : 'tool-calls', raw: undefined }, usage })
      return { stream: simulateReadableStream({ chunks }) }
    },
  })
}

/** The newest confirmation id in the prompt. */
export const lastId = (prompt: string) => [...prompt.matchAll(/confirmation_id\\*":\\*"([\w-]{43})/g)].at(-1)?.[1] ?? 'none'
export const placeLatest = (prompt: string): Step => ({ tool: 'place_order', args: { confirmation_id: lastId(prompt) } })
