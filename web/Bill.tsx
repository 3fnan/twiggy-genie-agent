import type { ReactNode } from 'react'
import type { CartView } from '../src/domain/cart.ts'
import { rupees } from './api.ts'
import { allergenName } from './fields.tsx'

const MARKS = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' }
type Item = { dish_id: string; name: string; quantity: number; price: number; veg_type?: keyof typeof MARKS }

/** The paper bill: used for the cart, the preview and past orders. */
export function Slip({ title, items, total, children }: { title: string; items: Item[]; total: number; children?: ReactNode }) {
  return (
    <section className="bill" aria-label={`Bill from ${title}`}>
      <h3>{title}</h3>
      <table>
        <tbody>
          {items.map(i => (
            <tr key={i.dish_id}>
              <td>{i.veg_type && <span className={`mark ${i.veg_type}`} role="img" aria-label={MARKS[i.veg_type]} />}</td>
              <td>{i.name}</td>
              <td>{i.quantity} × {rupees(i.price)}</td>
              <td>{rupees(i.quantity * i.price)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><th colSpan={3} scope="row">Total</th><td>{rupees(total)}</td></tr></tfoot>
      </table>
      {children}
    </section>
  )
}

export function Bill({ cart, city }: { cart: CartView; city: string }) {
  const { avoid_allergens, max_total, max_eta_minutes } = cart.limits
  const limits = [
    ...avoid_allergens.map(a => `no ${allergenName(a).toLowerCase()}`),
    ...(max_total === null ? [] : [`up to ${rupees(max_total)}`]),
    ...(max_eta_minutes === null ? [] : [`within ${max_eta_minutes} minutes`]),
  ]
  const rules = limits.length > 0 && <p>For this order: {limits.join(', ')}.</p>
  if (!cart.restaurant) return <section className="bill" aria-label="Empty bill"><h3>Your bill</h3><p>Nothing here yet. Ask Genie for a dish and it is written down here.</p>{rules}</section>
  return (
    <Slip title={cart.restaurant.name} items={cart.items} total={cart.total}>
      <p>About {cart.eta_minutes} minutes to your address in {city}.</p>
      {rules}
      {cart.problems.map(p => <p key={p.message} className="error">{p.message}</p>)}
    </Slip>
  )
}
