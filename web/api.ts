export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** The readable message from an error body, or a general one. */
export function errorText(body: string): string {
  try {
    const { message, hint } = JSON.parse(body).error
    return hint ? `${message} ${hint}` : message
  } catch {
    return 'Could not reach Twiggy. Check your connection and try again.'
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: { 'content-type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (!res.ok) throw new ApiError(res.status, errorText(await res.text()))
  return res.json()
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
export const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
