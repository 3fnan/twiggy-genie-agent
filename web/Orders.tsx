import { useCallback, useEffect, useState } from 'react'
import type { OrderStatus, OrderView } from '../src/domain/orders.ts'
import { api } from './api.ts'
import { Slip } from './Bill.tsx'

const STATUS_NAMES: Record<OrderStatus, string> = {
  PLACED: 'Placed', ACCEPTED: 'Accepted by the restaurant', PREPARING: 'Being prepared', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
}

const isOver = (status: OrderStatus) => status === 'DELIVERED' || status === 'CANCELLED'

/** Follows one order over server-sent events until it is delivered or cancelled. */
export function useLiveStatus(order: Pick<OrderView, 'id' | 'status'>): OrderStatus {
  const [status, setStatus] = useState(order.status)
  useEffect(() => {
    if (isOver(order.status)) return
    const source = new EventSource(`/api/orders/${order.id}/events`)
    source.onmessage = e => {
      setStatus(e.data)
      // Without this the browser would reconnect after the last event.
      if (isOver(e.data)) source.close()
    }
    return () => source.close()
  }, [order.id, order.status])
  return isOver(order.status) ? order.status : status
}

export const LiveStatus = ({ order }: { order: Pick<OrderView, 'id' | 'status'> }) => <p role="status"><strong>{STATUS_NAMES[useLiveStatus(order)]}</strong></p>

function OrderSlip({ order: o, onCancel }: { order: OrderView; onCancel: () => void }) {
  const status = useLiveStatus(o)
  return (
    <Slip title={o.restaurant.name} items={o.items} total={o.total}>
      <p>{new Date(o.placed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}, to {o.address}</p>
      <p role="status"><strong>{STATUS_NAMES[status]}</strong></p>
      {(status === 'PLACED' || status === 'ACCEPTED') && <button className="secondary" onClick={onCancel}>Cancel order</button>}
    </Slip>
  )
}

export function Orders() {
  const [orders, setOrders] = useState<OrderView[]>()
  const [error, setError] = useState('')
  const load = useCallback(() => { api<OrderView[]>('/orders').then(setOrders, e => setError(e.message)) }, [])
  useEffect(load, [load])

  async function cancel(id: string) {
    setError('')
    try { await api(`/orders/${id}/cancel`, { method: 'POST' }) } catch (err) { setError((err as Error).message) }
    load()
  }

  return (
    <>
      <h2>Your orders</h2>
      {error && <p role="alert" className="error">{error}</p>}
      {orders?.length === 0 && <p>No orders yet. Ask Genie for something to eat.</p>}
      <div className="slips">
        {orders?.map(o => <OrderSlip key={o.id} order={o} onCancel={() => cancel(o.id)} />)}
      </div>
    </>
  )
}
