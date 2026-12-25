import { useCallback, useEffect, useState } from 'react'
import type { CartView } from '../src/domain/cart.ts'
import type { Profile as ProfileData } from '../src/domain/profile.ts'
import { api, ApiError, rupees } from './api.ts'
import { Auth } from './Auth.tsx'
import { Bill } from './Bill.tsx'
import { Chat } from './Chat.tsx'
import { Orders } from './Orders.tsx'
import { Profile } from './Profile.tsx'

type Page = 'chat' | 'orders' | 'profile'
const PAGES: Record<Page, string> = { chat: 'Chat', orders: 'Orders', profile: 'Profile' }

export function App() {
  const [profile, setProfile] = useState<ProfileData | null>()
  const [problem, setProblem] = useState('')
  const [page, setPage] = useState<Page>('chat')
  const [cart, setCart] = useState<CartView>()
  const [billOpen, setBillOpen] = useState(false)

  const loadProfile = useCallback(async () => {
    try { setProfile(await api<ProfileData>('/profile')) } catch (err) {
      if (err instanceof ApiError && err.status === 401) setProfile(null)
      else setProblem((err as Error).message)
    }
  }, [])
  const loadCart = useCallback(() => { api<CartView>('/cart').then(setCart, () => {}) }, [])
  useEffect(() => { void loadProfile() }, [loadProfile])
  useEffect(() => { if (profile) loadCart() }, [profile, loadCart])

  if (problem) return <main className="gate"><p role="alert">{problem}</p></main>
  if (profile === undefined) return null
  if (profile === null) return <Auth onDone={loadProfile} />

  async function logOut() {
    await api('/logout', { method: 'POST' })
    setProfile(null)
    setPage('chat')
  }
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0

  return (
    <div className="shell">
      <header>
        <h1>Twiggy Genie</h1>
        <nav aria-label="Main">
          {(Object.keys(PAGES) as Page[]).map(p => (
            <button key={p} className="tab" aria-current={page === p ? 'page' : undefined} onClick={() => setPage(p)}>{PAGES[p]}</button>
          ))}
          <button className="tab" onClick={logOut}>Log out</button>
        </nav>
      </header>
      {/* Kept mounted so a reply keeps streaming while the user looks at another page. */}
      <main hidden={page !== 'chat'} className="counter">
        <Chat key={profile.user_id} userId={profile.user_id} onCartChange={loadCart} />
        <aside className={billOpen ? 'bill-side open' : 'bill-side'} aria-label="Your bill">
          <button className="bill-toggle" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)}>
            <span>{count === 0 ? 'Your bill is empty' : `${count} ${count === 1 ? 'item' : 'items'}, ${rupees(cart!.total)}`}</span>
            <span>{billOpen ? 'Hide' : 'Show bill'}</span>
          </button>
          <div className="bill-body">{cart && <Bill cart={cart} city={profile.city} />}</div>
        </aside>
      </main>
      {page === 'orders' && <main className="page"><Orders /></main>}
      {page === 'profile' && <main className="page"><Profile profile={profile} onSaved={p => { setProfile(p); loadCart() }} /></main>}
    </div>
  )
}
