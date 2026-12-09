type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 10_000

function prune(now: number) {
  if (buckets.size <= MAX_BUCKETS) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
    if (buckets.size <= MAX_BUCKETS) break
  }
  if (buckets.size > MAX_BUCKETS) {
    const oldest = [...buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt).slice(0, Math.ceil(buckets.size / 10))
    for (const [key] of oldest) buckets.delete(key)
  }
}

export function consumeRateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now()
  prune(now)
  const current = buckets.get(key)
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 }
  }
  current.count += 1
  if (current.count > limit) {
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) }
  }
  return { allowed: true, remaining: Math.max(0, limit - current.count), retryAfterSeconds: 0 }
}

export function clearRateLimit(key: string) {
  buckets.delete(key)
}

// What to do when the shared count can't be read (the database is unreachable or failing).
// - Default (fail open to this isolate's count): fine for forms like the newsletter or reviews, where letting a few
//   extra requests through during an outage hurts nobody and blocking would turn customers away.
// - failClosed: for anything that guards a secret someone could guess (passwords, sign-in and two-step codes, reset
//   tokens, order lookups). Each Cloudflare isolate has its own in-memory count, so falling back to it would let an
//   attacker spread across isolates make many times the allowed guesses while the database is degraded. These
//   endpoints need the database to do their work anyway, so a real customer loses nothing they could have had.
export type DurableLimitOptions = { failClosed?: boolean }
export type LimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number; unavailable?: boolean }
const STORE_DOWN_RETRY_SECONDS = 30

// Same contract as consumeRateLimit, but the count lives in the database so it holds across every Cloudflare Worker
// isolate. The in-memory check still runs first as a free fast path.
// The count and its window are updated in ONE statement (INSERT … ON CONFLICT … RETURNING), so concurrent requests
// can't both read an old count, and a window that has ended restarts at 1 without losing or double-counting tries.
export async function consumeDurableRateLimit(key: string, limit: number, windowMs: number, options: DurableLimitOptions = {}): Promise<LimitResult> {
  const local = consumeRateLimit(key, limit, windowMs)
  if (!local.allowed) return local
  try {
    const { db, hasRealDatabase } = await import('@/lib/prisma')
    const now = new Date()
    const resetAt = new Date(now.getTime() + windowMs)
    let bucket: { count: number; resetAt: Date }
    if (hasRealDatabase()) {
      const rows = await db.$queryRaw<Array<{ count: number; resetAt: Date }>>`
        INSERT INTO "RateLimitBucket" ("id", "key", "count", "resetAt") VALUES (${`rl_${crypto.randomUUID()}`}, ${key}, 1, ${resetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
          "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN ${resetAt} ELSE "RateLimitBucket"."resetAt" END
        RETURNING "count", "resetAt"`
      if (!rows?.[0]) throw new Error('rate limit row not returned')
      bucket = { count: Number(rows[0].count), resetAt: new Date(rows[0].resetAt) }
    } else {
      // The in-memory development mock has no SQL: the same steps, one by one.
      bucket = await db.rateLimitBucket.upsert({ where: { key }, create: { key, count: 1, resetAt }, update: { count: { increment: 1 } } })
      if (bucket.resetAt <= now) {
        await db.rateLimitBucket.updateMany({ where: { key, resetAt: { lte: now } }, data: { count: 1, resetAt } })
        bucket = { count: 1, resetAt }
      }
    }
    if (Math.random() < 0.01) await db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } })
    if (bucket.count > limit) return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt.getTime() - now.getTime()) / 1000)) }
    return { allowed: true, remaining: Math.max(0, limit - bucket.count), retryAfterSeconds: 0 }
  } catch (error) {
    const prefix = key.split(':')[0]
    if (options.failClosed) {
      console.error(JSON.stringify({ component: 'rate-limit', event: 'store-unavailable', policy: 'deny', key: prefix, error: error instanceof Error ? error.name : typeof error }))
      return { allowed: false, remaining: 0, retryAfterSeconds: STORE_DOWN_RETRY_SECONDS, unavailable: true }
    }
    console.error(JSON.stringify({ component: 'rate-limit', event: 'store-unavailable', policy: 'local', key: prefix, error: error instanceof Error ? error.name : typeof error }))
    return local
  }
}

// Whether a key has reached its limit, without counting another try (a lockout check). With failClosed, an
// unreadable count counts as reached.
export async function durableLimitReached(key: string, limit: number, options: DurableLimitOptions = {}) {
  try {
    const { db } = await import('@/lib/prisma')
    const bucket = await db.rateLimitBucket.findUnique({ where: { key } })
    return !!bucket && bucket.resetAt > new Date() && bucket.count >= limit
  } catch (error) {
    console.error(JSON.stringify({ component: 'rate-limit', event: 'lockout-check-unavailable', policy: options.failClosed ? 'deny' : 'allow', key: key.split(':')[0], error: error instanceof Error ? error.name : typeof error }))
    return !!options.failClosed
  }
}

export async function clearDurableRateLimit(key: string) {
  clearRateLimit(key)
  try {
    const { db } = await import('@/lib/prisma')
    await db.rateLimitBucket.deleteMany({ where: { key } })
  } catch {}
}
