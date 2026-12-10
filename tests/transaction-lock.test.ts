import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { withRequestTransactionLock } from '@/lib/prisma'

// One request's transactions at a time per Worker isolate (lib/prisma.ts): Prisma's shared batch dispatcher would
// otherwise run one request's transaction queries in another request's context, which hangs on Workers.
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('withRequestTransactionLock', () => {
  it("runs a second request's transaction only after the first one finished", async () => {
    const a = {}, b = {}, events: string[] = []
    const first = withRequestTransactionLock(async () => { events.push('a start'); await sleep(40); events.push('a end') }, a)
    await sleep(5)
    const second = withRequestTransactionLock(async () => { events.push('b start'); events.push('b end') }, b)
    await Promise.all([first, second])
    assert.deepEqual(events, ['a start', 'a end', 'b start', 'b end'])
  })

  it('lets the same request run several at once (nested or side by side) without waiting on itself', async () => {
    const a = {}, events: string[] = []
    await withRequestTransactionLock(async () => {
      events.push('outer')
      await Promise.all([
        withRequestTransactionLock(async () => { await sleep(10); events.push('inner 1') }, a),
        withRequestTransactionLock(async () => { events.push('inner 2') }, a),
      ])
    }, a)
    assert.deepEqual(events, ['outer', 'inner 2', 'inner 1'])
  })

  it('frees the lock when the work throws', async () => {
    const a = {}, b = {}
    await assert.rejects(withRequestTransactionLock(async () => { throw new Error('boom') }, a), /boom/)
    let ran = false
    await withRequestTransactionLock(async () => { ran = true }, b)
    assert.equal(ran, true)
  })

  it('without a request (Node, scripts, tests) it does not serialise at all', async () => {
    const events: string[] = []
    await Promise.all([
      withRequestTransactionLock(async () => { await sleep(20); events.push('slow') }, null),
      withRequestTransactionLock(async () => { events.push('fast') }, null),
    ])
    assert.deepEqual(events, ['fast', 'slow'])
  })

  it('waits on a timer, never on a promise another request settles', () => {
    const src = readFileSync('lib/prisma.ts', 'utf8')
    const body = src.slice(src.indexOf('export async function withRequestTransactionLock'), src.indexOf('export async function runInteractiveTransaction'))
    assert.match(body, /await new Promise\(resolve => setTimeout\(resolve, TX_LOCK_POLL_MS\)\)/)
    assert.match(src, /return await withRequestTransactionLock\(\(\) => client\.\$transaction\(/)
    assert.match(src, /withRequestTransactionLock\(\(\) => \(getClient\(\) as any\)\.\$transaction\(arg, options\)\)/)
  })
})
