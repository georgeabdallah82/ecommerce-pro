import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'

// The database is configured but cannot be reached (a closed local port), so the limiter takes its real
// PostgreSQL path and that path fails, as it would during a Neon outage. This file runs in its own process,
// so pointing the database URL here does not affect any other test. Nothing connects anywhere else.
process.env.NEON_DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/none'

type Limiter = typeof import('@/lib/rate-limit')
let limiter: Limiter
const errors: string[] = []
before(async () => {
  limiter = await import('@/lib/rate-limit')
  console.error = (line: string) => { errors.push(String(line)) }
})
const lastLog = () => JSON.parse(errors[errors.length - 1])

describe('durable rate limit when the database is unreachable', () => {
  it('refuses a guarded try (sign-in, codes, reset tokens) instead of trusting one isolate\'s count', async () => {
    const result = await limiter.consumeDurableRateLimit(`admin-login:${Math.random()}`, 5, 60_000, { failClosed: true })
    assert.deepEqual(result, { allowed: false, remaining: 0, retryAfterSeconds: 30, unavailable: true })
    assert.equal(lastLog().policy, 'deny')
  })

  it('lets an ordinary form fall back to this isolate\'s count so customers are not turned away', async () => {
    const key = `newsletter:${Math.random()}`
    const first = await limiter.consumeDurableRateLimit(key, 2, 60_000)
    assert.equal(first.allowed, true)
    assert.equal(first.unavailable, undefined)
    assert.equal(lastLog().policy, 'local')
    await limiter.consumeDurableRateLimit(key, 2, 60_000)
    assert.equal((await limiter.consumeDurableRateLimit(key, 2, 60_000)).allowed, false, 'the local count still limits')
  })

  it('treats an unreadable lockout as locked only for guarded checks', async () => {
    assert.equal(await limiter.durableLimitReached(`phone-code:${Math.random()}`, 5, { failClosed: true }), true)
    assert.equal(await limiter.durableLimitReached(`phone-code:${Math.random()}`, 5), false)
  })

  it('logs one JSON line naming the key type, never the key itself or the database message', async () => {
    const before = errors.length
    await limiter.consumeDurableRateLimit('admin-login:owner@example.com', 5, 60_000, { failClosed: true })
    const lines = errors.slice(before)
    assert.equal(lines.length, 1)
    const entry = JSON.parse(lines[0])
    assert.deepEqual(Object.keys(entry).sort(), ['component', 'error', 'event', 'key', 'policy'])
    assert.equal(entry.key, 'admin-login')
    assert.doesNotMatch(lines[0], /owner@example\.com|127\.0\.0\.1|nobody|nothing/)
  })
})
