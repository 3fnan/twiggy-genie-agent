import { useState, type FormEvent } from 'react'
import { api } from './api.ts'
import { FoodFields, type FoodValues } from './fields.tsx'

export function Auth({ onDone }: { onDone: () => Promise<void> }) {
  const [isNew, setIsNew] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [food, setFood] = useState<FoodValues>({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(isNew ? '/signup' : '/login', { body: isNew ? { email, password, ...food } : { email, password } })
      await onDone()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="gate">
      <div className="gate-words">
        <h1>Tell Genie what you feel like eating</h1>
        <p>“Something spicy under ₹300, no peanuts.” Genie finds it, writes the bill and orders after you say yes.</p>
      </div>
      <form className="slip" onSubmit={submit}>
        <h2>{isNew ? 'Create your account' : 'Log in'}</h2>
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Password{isNew && ' (8 characters or more)'}
          <input type="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 8 : undefined} required value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        {isNew && <FoodFields value={food} onChange={setFood} />}
        {error && <p role="alert" className="error">{error}</p>}
        <button className="primary" disabled={busy}>{isNew ? 'Create account' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => { setIsNew(!isNew); setError('') }}>{isNew ? 'I already have an account' : 'I am new here'}</button>
      </form>
    </main>
  )
}
