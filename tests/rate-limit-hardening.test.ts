import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { db } from '@/lib/prisma'
import { clearRateLimit, consumeDurableRateLimit } from '@/lib/rate-limit'

// These run against the in-memory development store. The real-Postgres path (one INSERT … ON CONFLICT statement)
// is checked by the source assertions at the bottom; tests/rate-limit-store-down.test.ts covers an unreachable database.


describe('durable rate limit: shared count across isolates', () => {
  it('blocks the next try even when this isolate has never seen the key (another isolate used the tries)', async () => {
    const key = `iso:${Math.random()}`
    for (let i = 0; i < 3; i++) {
      assert.equal((await consumeDurableRateLimit(key, 3, 60_000)).allowed, true)
      clearRateLimit(key) // a fresh isolate: no local memory of earlier tries
    }
    const fourth = await consumeDurableRateLimit(key, 3, 60_000)
    assert.equal(fourth.allowed, false)
    assert.ok(fourth.retryAfterSeconds > 0)
  })

  it('counts every one of many tries made at the same moment, never letting more than the limit through', async () => {
    const key = `burst:${Math.random()}`
    const results = await Promise.all(Array.from({ length: 20 }, async () => {
      const r = await consumeDurableRateLimit(key, 5, 60_000)
      clearRateLimit(key)
      return r
    }))
    assert.equal(results.filter((r) => r.allowed).length, 5)
  })

  it('starts a new window at 1 once the old one has ended', async () => {
    const key = `reset:${Math.random()}`
    await consumeDurableRateLimit(key, 1, 60_000)
    clearRateLimit(key)
    assert.equal((await consumeDurableRateLimit(key, 1, 60_000)).allowed, false)
    await db.rateLimitBucket.updateMany({ where: { key }, data: { resetAt: new Date(Date.now() - 1000) } })
    clearRateLimit(key)
    const fresh = await consumeDurableRateLimit(key, 1, 60_000)
    assert.equal(fresh.allowed, true)
    assert.equal(fresh.remaining, 0)
  })
})

describe('durable rate limit: wiring', () => {
  const read = (p: string) => readFileSync(p, 'utf8')

  it('updates the count and its window in one atomic statement on a real database', () => {
    const src = read('lib/rate-limit.ts')
    assert.match(src, /INSERT INTO "RateLimitBucket"[\s\S]*ON CONFLICT \("key"\) DO UPDATE SET[\s\S]*RETURNING "count", "resetAt"/)
  })

  it('guards every credential-guessing endpoint with the deny-when-unavailable policy', () => {
    const guarded: Array<[string, number]> = [
      ['app/account/login/server.ts', 2],
      ['app/api/admin/login/route.ts', 2],
      ['app/api/admin/login/code/route.ts', 1],
      ['app/api/admin/login/enroll/route.ts', 1],
      ['app/api/admin/reauth/route.ts', 1],
      ['app/api/account/password/route.ts', 1],
      ['app/api/account/delete/route.ts', 1],
      ['app/api/auth/reset-password/route.ts', 1],
      ['app/api/mobile/v1/auth/login/route.ts', 2],
      ['app/api/mobile/v1/auth/code/route.ts', 1],
      ['app/api/orders/lookup/route.ts', 2],
      ['lib/phone-sign-in.ts', 5],
      ['lib/assistant/orders.ts', 2],
    ]
    for (const [file, count] of guarded) {
      const found = (read(file).match(/\{ failClosed: true \}/g) || []).length
      assert.equal(found, count, `${file} should guard ${count} limit check(s)`)
    }
  })
})
