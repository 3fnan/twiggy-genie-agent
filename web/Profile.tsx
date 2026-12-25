import { useEffect, useState, type FormEvent } from 'react'
import type { Profile as ProfileData } from '../src/domain/profile.ts'
import { api } from './api.ts'
import { FoodFields, type FoodValues } from './fields.tsx'

export function Profile({ profile, onSaved }: { profile: ProfileData; onSaved: (p: ProfileData) => void }) {
  const [food, setFood] = useState<FoodValues>(profile)
  const [address, setAddress] = useState(profile.address)
  const [spot, setSpot] = useState<{ lat: number; lng: number }>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function save(e: FormEvent) {
    e.preventDefault()
    setMessage('')
    setError('')
    const { city, diet, allergens, budget } = food
    // Without a new spot, a changed city moves the address to that city's centre.
    const move = city !== profile.city || spot ? { city, ...spot } : {}
    try {
      onSaved(await api<ProfileData>('/profile', { method: 'PUT', body: { ...move, address, diet, allergens, budget } }))
      setSpot(undefined)
      setMessage('Profile saved')
    } catch (err) { setError((err as Error).message) }
  }
  function locate() {
    setError('')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { setSpot({ lat: coords.latitude, lng: coords.longitude }); setMessage('Location found. Save your profile to use it.') },
      () => setError('Your browser did not share a location. Delivery times are counted from the city centre.'),
    )
  }

  return (
    <>
      <h2>Your profile</h2>
      <form className="slip" onSubmit={save}>
        <FoodFields value={food} onChange={setFood} />
        <label>Address<input required maxLength={200} value={address} onChange={e => setAddress(e.target.value)} /></label>
        <button type="button" className="secondary" onClick={locate}>Use my location</button>
        {error && <p role="alert" className="error">{error}</p>}
        <p role="status">{message}</p>
        <button className="primary">Save profile</button>
      </form>
      <Tokens />
    </>
  )
}

type Token = { id: string; label: string; expires_at: string }

function Tokens() {
  const [tokens, setTokens] = useState<Token[]>([])
  const [label, setLabel] = useState('')
  const [fresh, setFresh] = useState('')
  const [error, setError] = useState('')
  const load = () => { api<Token[]>('/tokens').then(setTokens, e => setError(e.message)) }
  useEffect(load, [])

  async function create(e: FormEvent) {
    e.preventDefault()
    try {
      setFresh((await api<{ token: string }>('/tokens', { body: { label } })).token)
      setLabel('')
      load()
    } catch (err) { setError((err as Error).message) }
  }
  async function revoke(id: string) {
    try { await api(`/tokens/${id}`, { method: 'DELETE' }) } catch (err) { setError((err as Error).message) }
    load()
  }

  return (
    <section className="slip">
      <h2>Order from another assistant</h2>
      <p>Connect Claude, Cursor or any MCP app to <code>{location.origin}/mcp</code> with a token. It can order food for you, but it cannot change your allergies.</p>
      {error && <p role="alert" className="error">{error}</p>}
      {fresh && <p role="status">Copy this token now. It is shown only once.<code className="token">{fresh}</code></p>}
      <ul className="tokens">
        {tokens.map(t => (
          <li key={t.id}><span>{t.label}, until {new Date(t.expires_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>
            <button className="link" onClick={() => revoke(t.id)} aria-label={`Revoke ${t.label}`}>Revoke</button></li>
        ))}
      </ul>
      <form className="row" onSubmit={create}>
        <label>Name of the app<input required maxLength={60} placeholder="Cursor" value={label} onChange={e => setLabel(e.target.value)} /></label>
        <button className="secondary">Create token</button>
      </form>
    </section>
  )
}
