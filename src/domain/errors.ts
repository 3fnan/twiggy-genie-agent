export type ErrorCode =
  | 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED' | 'RESTAURANT_CLOSED' | 'OUT_OF_AREA' | 'DIFFERENT_RESTAURANT' | 'LIMIT_EXCEEDED'
  | 'EMPTY_CART' | 'CONFIRMATION_INVALID' | 'CONFIRMATION_EXPIRED' | 'CART_CHANGED' | 'TOO_LATE_TO_CANCEL'
  | 'NOT_FOUND' | 'INVALID_INPUT' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'CHAT_OFF'

/** An expected refusal. Its message and hint are safe to show to users and assistants. */
export class DomainError extends Error {
  code: ErrorCode
  hint?: string
  constructor(code: ErrorCode, message: string, hint?: string) {
    super(message)
    this.code = code
    this.hint = hint
  }
}
