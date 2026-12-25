import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport, getToolName, type UIMessage } from 'ai'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { OrderView, Preview } from '../src/domain/orders.ts'
import { api, errorText, rupees } from './api.ts'
import { Slip } from './Bill.tsx'
import { LiveStatus } from './Orders.tsx'
import { isTool, ToolTrace, type ToolPart } from './ToolTrace.tsx'
import { canListen, listen, speak } from './voice.ts'

const IDEAS = ['Something spicy under ₹300 in 45 minutes', 'A light veg dinner', 'Masala dosa for two', 'Kuch meetha khilao']

const transport = new DefaultChatTransport({
  api: '/api/chat',
  // The server keeps the history. It only needs the new message.
  prepareSendMessagesRequest: ({ id, messages }) => ({
    body: { conversation_id: id, text: messages.at(-1)!.parts.map(p => (p.type === 'text' ? p.text : '')).join('') },
  }),
})

export function Chat({ userId, onCartChange }: { userId: string; onCartChange: () => void }) {
  const key = `conversation:${userId}`
  const [id, setId] = useState(() => localStorage.getItem(key) ?? crypto.randomUUID())
  const [saved, setSaved] = useState<UIMessage[]>()
  useEffect(() => {
    localStorage.setItem(key, id)
    let current = true
    // A new conversation does not exist on the server yet, so "not found" just means empty.
    api<UIMessage[]>(`/conversations/${id}`).then(m => current && setSaved(m), () => current && setSaved([]))
    return () => { current = false }
  }, [key, id])

  if (!saved) return <section className="chat" aria-busy="true" />
  return <Conversation key={id} id={id} saved={saved} onCartChange={onCartChange} onNew={() => { setSaved(undefined); setId(crypto.randomUUID()) }} />
}

function Conversation({ id, saved, onCartChange, onNew }: { id: string; saved: UIMessage[]; onCartChange: () => void; onNew: () => void }) {
  const spoken = useRef(false)
  const { messages, sendMessage, status, error } = useChat({
    id, messages: saved, transport,
    // Asked aloud, answered aloud.
    onFinish: ({ message }) => { if (spoken.current) speak(message.parts.map(p => (p.type === 'text' ? p.text : '')).join(' ')) },
  })
  const mic = useRef<ReturnType<typeof listen>>(undefined)
  const [listening, setListening] = useState(false)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const ready = status === 'ready' || status === 'error'

  const toolsDone = useMemo(() => messages.flatMap(m => m.parts).filter(p => isTool(p) && p.state === 'output-available').length, [messages])
  useEffect(() => { if (toolsDone > 0) onCartChange() }, [toolsDone, onCartChange])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages, error])

  useEffect(() => () => { mic.current?.cancel(); speechSynthesis?.cancel() }, [])

  function send(message: string, aloud = false) {
    if (!message.trim() || !ready) return
    mic.current?.cancel() // typing or tapping while the microphone is on must not send twice
    mic.current = undefined
    spoken.current = aloud
    void sendMessage({ text: message.trim() })
    setText('')
  }
  function talk() {
    if (mic.current) return mic.current.finish()
    speechSynthesis.cancel()
    setListening(true)
    mic.current = listen({ onText: setText, onEnd: said => { mic.current = undefined; setListening(false); send(said, true) } })
  }
  const submit = (e: FormEvent) => { e.preventDefault(); send(text) }

  return (
    <section className="chat" aria-label="Chat with Genie">
      <div className="log" role="log" aria-live="polite" tabIndex={0}>
        {messages.length === 0 && (
          <div className="ideas">
            <h2>What do you feel like eating?</h2>
            <ul>{IDEAS.map(idea => <li key={idea}><button onClick={() => send(idea)}>{idea}</button></li>)}</ul>
          </div>
        )}
        {messages.map((m, i) => (
          <article key={m.id} className={m.role} aria-label={m.role === 'user' ? 'You' : 'Genie'}>
            {m.parts.map((part, j) => {
              if (part.type === 'text') return <p key={j} className="words">{part.text}</p>
              if (!isTool(part)) return null
              return (
                <div key={j}>
                  <ToolTrace part={part} />
                  <Card part={part} live={ready && i === messages.length - 1} onYes={() => send('Yes, order')} onChange={() => input.current?.focus()} />
                </div>
              )
            })}
          </article>
        ))}
        {status === 'submitted' && <p className="trace working">Genie is thinking…</p>}
        {error && <p role="alert" className="error">{error.message.startsWith('{') ? errorText(error.message) : error.message}</p>}
        <div ref={end} />
      </div>
      <form className="ask" onSubmit={submit}>
        <label htmlFor="ask" className="hidden">Message to Genie</label>
        <textarea id="ask" ref={input} rows={1} maxLength={1000} placeholder="Biryani for two, no peanuts" value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text) } }} />
        <button className="primary" disabled={!ready || !text.trim()}>Send</button>
        {canListen && <button type="button" className="secondary" aria-pressed={listening} disabled={!ready} onClick={talk}>{listening ? 'Listening…' : 'Speak'}</button>}
        {messages.length > 0 && <button type="button" className="link" disabled={!ready} onClick={onNew}>New chat</button>}
      </form>
    </section>
  )
}

/** The bill to approve, the second question for large orders, or the placed order. */
function Card({ part, live, onYes, onChange }: { part: ToolPart; live: boolean; onYes: () => void; onChange: () => void }) {
  if (part.state !== 'output-available') return null
  const out = part.output as any
  if (out.error) return null
  const actions = live && (
    <div className="actions">
      <button className="primary" onClick={onYes}>Yes, order</button>
      <button className="secondary" onClick={onChange}>Change it</button>
    </div>
  )
  const name = getToolName(part)
  if (name === 'preview_order') {
    const p = out as Preview
    return (
      <Slip title={p.restaurant.name} items={p.items} total={p.total}>
        <p>To {p.address}, in about {p.eta_minutes} minutes.</p>
        {p.warnings.map(w => <p key={w} className="error">{w}</p>)}
        {actions}
      </Slip>
    )
  }
  if (name === 'place_order' && out.status === 'needs_second_confirmation') {
    return <section className="bill" aria-label="Second confirmation"><h3>Order for {rupees(out.total)}?</h3><p>This is a large order, so please confirm once more.</p>{actions}</section>
  }
  if (name === 'place_order') {
    const order = out.order as OrderView
    return <Slip title={order.restaurant.name} items={order.items} total={order.total}><p className="stamp">Ordered</p><LiveStatus order={order} /></Slip>
  }
  return null
}
