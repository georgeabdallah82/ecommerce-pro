import { describe, it } from 'node:test'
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
