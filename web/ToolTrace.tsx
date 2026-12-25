import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from 'ai'
import { rupees } from './api.ts'

export type ToolPart = ToolUIPart | DynamicToolUIPart
export const isTool = (part: UIMessage['parts'][number]): part is ToolPart => isToolUIPart(part)

const WORKING: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading a menu', add_to_cart: 'Updating the bill', view_cart: 'Checking the bill',
  preview_order: 'Checking the order', place_order: 'Placing the order', track_order: 'Checking the order status', cancel_order: 'Cancelling the order',
}
const REASONS: Record<string, string> = {
  allergen: 'contain an allergen you avoid', diet: 'do not fit your diet', price: 'cost too much', eta: 'take too long',
  spice: 'have the wrong spice level', rating: 'are rated too low', closed: 'are from closed restaurants',
}

/** One readable line for a finished tool call. */
function outcome(name: string, out: any): string {
  if (out.error) return `Not possible: ${out.error.message}`
  switch (name) {
    case 'search_restaurants': {
      const n = out.restaurants.length
      if (n > 0) return `Found ${n} ${n === 1 ? 'restaurant' : 'restaurants'}: ${out.restaurants.map((r: any) => r.name).join(', ')}`
      const why = Object.entries(out.no_match_reasons).map(([reason, count]) => `${count} ${REASONS[reason] ?? reason}`)
      return why.length > 0 ? `No match: ${why.join(', ')}` : 'No match: not sold in your city'
    }
    case 'get_menu': return `Read the menu of ${out.restaurant.name}`
    case 'add_to_cart':
    case 'view_cart': return out.restaurant ? `Bill is now ${rupees(out.total)} at ${out.restaurant.name}` : 'The bill is empty'
    case 'preview_order': return 'Checked the order against your diet, allergies and limits'
    case 'place_order': return out.status === 'placed' ? 'Order placed' : 'This large order needs a second yes'
    case 'track_order':
    case 'cancel_order': return `Order status: ${out.status.toLowerCase().replaceAll('_', ' ')}`
    default: return name
  }
}

export function ToolTrace({ part }: { part: ToolPart }) {
  const name = getToolName(part)
  if (part.state === 'output-error') return <p className="trace error">Not possible: something went wrong with this step.</p>
  if (part.state !== 'output-available') return <p className="trace working">{WORKING[name] ?? name}…</p>
  return (
    <details className="trace">
      <summary>{outcome(name, part.output)}</summary>
      <pre tabIndex={0}>{name} {JSON.stringify(part.input, null, 2)}{'\n\n'}{JSON.stringify(part.output, null, 2)}</pre>
    </details>
  )
}
