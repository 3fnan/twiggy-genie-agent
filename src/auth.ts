import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { and, eq, gt } from 'drizzle-orm'
import type { Db } from './db/client.ts'
import { profiles, tokens, users } from './db/schema.ts'
import { DomainError } from './domain/errors.ts'
import type { UserContext } from './domain/profile.ts'

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>

export const newSecret = () => randomBytes(32).toString('base64url')
/** Plain SHA-256 is enough for random 32-byte secrets; passwords use scrypt. */
export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex')

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`
}

const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`

/** The user ID, or an error that does not reveal whether the email exists. */
export async function checkLogin(db: Db, email: string, password: string): Promise<string> {
  const [user] = await db.select().from(users).where(eq(users.email, email))
  const [salt, hash] = (user?.password_hash ?? DUMMY_HASH).split(':') as [string, string]
  const matches = timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'))
  if (!user || !matches) throw new DomainError('UNAUTHORIZED', 'Wrong email or password.')
  return user.id
}

export async function issueToken(db: Db, userId: string, kind: 'session' | 'mcp', label: string, ttlMinutes: number) {
  const token = newSecret()
  const [row] = await db.insert(tokens).values({
    user_id: userId, kind, label, token_hash: hashSecret(token), expires_at: new Date(Date.now() + ttlMinutes * 60_000),
  }).returning({ id: tokens.id, label: tokens.label, expires_at: tokens.expires_at })
  return { token, ...row! }
}

export async function userFromToken(db: Db, token: string, kind: 'session' | 'mcp' = 'mcp'): Promise<UserContext | null> {
  const [row] = await db.select({ profile: profiles }).from(tokens)
    .innerJoin(profiles, eq(profiles.user_id, tokens.user_id))
    .where(and(eq(tokens.token_hash, hashSecret(token)), eq(tokens.kind, kind), gt(tokens.expires_at, new Date())))
  return row ? { userId: row.profile.user_id, profile: row.profile } : null
}

/** Allows `max` calls per key in each window. */
export function rateLimiter(max: number, windowMs: number) {
  // shortcut: kept in memory, so it covers one instance; move to Postgres before running several
  const hits = new Map<string, { count: number; resetAt: number }>()
  return (key: string) => {
    const now = Date.now()
    if (hits.size > 10_000) for (const [k, h] of hits) if (h.resetAt <= now) hits.delete(k)
    let hit = hits.get(key)
    if (!hit || hit.resetAt <= now) hits.set(key, (hit = { count: 0, resetAt: now + windowMs }))
    if (++hit.count > max) throw new DomainError('RATE_LIMITED', 'Too many attempts. Try again later.')
  }
}
