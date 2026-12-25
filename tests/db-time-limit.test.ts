import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { DatabaseTimeoutError, READ_TIMEOUT_MS, WRITE_TIMEOUT_MS, isPlainRead, timedQuery, withTimeLimit } from '@/lib/prisma'

// Database calls have a time limit; a stalled plain read is tried once more (lib/prisma.ts, "Time limits").
const never = () => new Promise<never>(() => {})

describe('database time limits', () => {
  it('stays under the 20-second hang mark even when a read is retried', () => {
    assert.ok(READ_TIMEOUT_MS * 2 < 20_000)
    assert.ok(WRITE_TIMEOUT_MS < 20_000)
  })
  it('tells plain reads from anything that may write or lock', () => {
    assert.equal(isPlainRead('SELECT "id" FROM "User" WHERE "id" = $1'), true)
    assert.equal(isPlainRead('  select 1'), true)
    assert.equal(isPlainRead('INSERT INTO "Order" ("id") VALUES ($1) RETURNING "id"'), false)
    assert.equal(isPlainRead('UPDATE "Product" SET "stock" = 1'), false)
    assert.equal(isPlainRead('WITH x AS (DELETE FROM "Cart" RETURNING *) SELECT * FROM x'), false)
    assert.equal(isPlainRead('SELECT * FROM "Product" WHERE "id" = $1 FOR UPDATE'), false)
  })
  it('a call that never answers fails with a clear error instead of hanging', async () => {
    await assert.rejects(withTimeLimit(never, 20), (e: unknown) => e instanceof DatabaseTimeoutError && /did not answer/.test((e as Error).message))
    assert.equal(await withTimeLimit(async () => 7, 1000), 7)
  })
  it('a stalled read is tried once more on a new connection; a write is never repeated', async () => {
    const t = (globalThis as any).setTimeout
    // Run the real logic with short timers.
    ;(globalThis as any).setTimeout = (fn: () => void, _ms: number) => t(fn, 5)
    try {
      let calls = 0, retried = 0
      const read = await timedQuery('SELECT 1', async () => (++calls === 1 ? never() : 'ok'), () => { retried++ })
      assert.deepEqual([read, calls, retried], ['ok', 2, 1])
      let writes = 0
      await assert.rejects(timedQuery('INSERT INTO "X" VALUES (1)', async () => { writes++; return never() }, () => {}), DatabaseTimeoutError)
      assert.equal(writes, 1)
      let failing = 0
      await assert.rejects(timedQuery('SELECT 1', async () => { failing++; throw new Error('boom') }, () => {}), /boom/)
      assert.equal(failing, 1, 'a real error is not retried')
    } finally { (globalThis as any).setTimeout = t }
  })
})

import { noteDbStall, recentDays, parseWatchState } from '@/lib/production-watch'
import { serverTiming } from '@/lib/db-request-stats'

describe('database stall counts and timing', () => {
  it('counts every stall by day and page, and never alerts', () => {
    const now = Date.UTC(2026, 11, 25, 12)
    let { state, alert } = noteDbStall(null, now, '/api/admin/notices')
    assert.equal(alert, false)
    ;({ state, alert } = noteDbStall(state, now + 1000, '/api/admin/notices', 2))
    assert.equal(alert, false)
    assert.equal(state.keys['/api/admin/notices'], 3)
    assert.equal(recentDays(state, now), 3)
    assert.equal(recentDays(state, now + 8 * 86_400_000), 0, 'older than 7 days drops out')
    assert.equal(recentDays(parseWatchState(JSON.stringify(state)), now), 3, 'survives being saved')
    assert.equal(recentDays(null, now), 0)
  })
  it('the timing header shows database time and query count only when there were queries', () => {
    assert.equal(serverTiming({ queries: 3, ms: 42.04, retries: 0, timeouts: 0 }, 120), 'db;dur=42.0;desc="3 queries", app;dur=120.0')
    assert.equal(serverTiming({ queries: 1, ms: 5, retries: 0, timeouts: 0 }, 9), 'db;dur=5.0;desc="1 query", app;dur=9.0')
    assert.equal(serverTiming(undefined, 7), 'app;dur=7.0')
  })
  it('a request records its queries, retries and time-outs', async () => {
    const t = (globalThis as any).setTimeout
    ;(globalThis as any).setTimeout = (fn: () => void, _ms: number) => t(fn, 5)
    try {
      const stats = { queries: 0, ms: 0, retries: 0, timeouts: 0 }
      let n = 0
      await timedQuery('SELECT 1', async () => (++n === 1 ? never() : 1), () => {}, stats)
      await assert.rejects(timedQuery('SELECT 1', async () => never(), () => {}, stats))
      await assert.rejects(timedQuery('UPDATE "X" SET a = 1', async () => never(), () => {}, stats))
      assert.deepEqual({ q: stats.queries, r: stats.retries, t: stats.timeouts }, { q: 3, r: 2, t: 2 })
    } finally { (globalThis as any).setTimeout = t }
  })
  it('the Worker records stalls when the request ends and sends timing on staff sites only', () => {
    const worker = readFileSync('worker.ts', 'utf8')
    assert.match(worker, /if \(db\?\.retries\) await recordWatch\('db', DB_RETRIES_KEY/)
    assert.match(worker, /if \(db\?\.timeouts\) await recordWatch\('db', DB_TIMEOUTS_KEY/)
    assert.match(worker, /url\.pathname === '\/api\/health' \|\| url\.hostname === env_\(env, 'ADMIN_HOST'\) \|\| url\.hostname === env_\(env, 'POS_HOST'\)/)
    assert.match(readFileSync('components/website-status.tsx', 'utf8'), /Slow answers fixed by a retry/)
  })
})

import { routeError } from '@/lib/api-error'
import { DatabaseTimeoutError as TimeoutFromModule, isDatabaseTimeout } from '@/lib/db-timeout'

describe('a database time-out is answered as "try again", never as signed out', () => {
  it('is recognised directly and when Prisma wraps it', () => {
    assert.equal(isDatabaseTimeout(new TimeoutFromModule(8000)), true)
    assert.equal(isDatabaseTimeout(Object.assign(new Error('Driver adapter error'), { cause: new TimeoutFromModule(8000) })), true)
    assert.equal(isDatabaseTimeout(new Error('The database did not answer within 15 seconds')), true)
    assert.equal(isDatabaseTimeout(new Error('unique constraint')), false)
  })
  it('API routes answer 503 with a retry message', async () => {
    const res = routeError(new TimeoutFromModule(8000), 'Unable to load', 400)
    assert.equal(res.status, 503)
    assert.match((await res.json()).error, /slow to answer right now/)
  })
  it('the session lookup passes a time-out on instead of treating the person as signed out', () => {
    assert.match(readFileSync('lib/auth.ts', 'utf8'), /if \(isDatabaseTimeout\(error\)\) throw error\n    return null/)
  })
})
