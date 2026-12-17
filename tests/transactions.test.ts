import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { TransactionUnavailableError, resetTransactionState, runInteractiveTransaction } from '@/lib/prisma'

// A stand-in for the database client's $transaction: `behave` decides what each attempt does.
function fakeClient(behave: (attempt: number, options: any, run: () => Promise<any>) => Promise<any>) {
  let attempt = 0
  const calls: any[] = []
  return {
    calls,
    async $transaction(fn: (tx: any) => Promise<any>, options: any) {
      calls.push(options)
      return behave(attempt++, options, () => fn({ isTx: true }))
    },
  }
}
const prismaError = (code: string, message = 'x') => Object.assign(new Error(message), { name: 'PrismaClientKnownRequestError', code })
const cannotStart = () => Object.assign(new Error('Transaction API error: unable to start a transaction'), { name: 'PrismaClientUnknownRequestError' })

beforeEach(() => resetTransactionState())

describe('runInteractiveTransaction', () => {
  it('runs the work inside a real transaction with the longer limit', async () => {
    const client = fakeClient((_a, _o, run) => run())
    const seen: any[] = []
    const result = await runInteractiveTransaction(client, async tx => { seen.push(tx.isTx); return 'done' })
    assert.equal(result, 'done')
    assert.deepEqual(seen, [true])
    assert.equal(client.calls[0].timeout, 15_000)
  })

  it('passes errors from the work itself straight through, without running it again', async () => {
    let runs = 0
    const client = fakeClient((_a, _o, run) => run())
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++; throw new Error('Out of stock') }), /Out of stock/)
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++; throw prismaError('P2002', 'Unique constraint failed') }), /Unique constraint/)
    assert.equal(runs, 2)
  })

  it('never runs the steps outside a transaction: a timeout part-way (rolled back) answers "try again"', async () => {
    const txMarker = { isTx: true }
    const runs: string[] = []
    const client = { async $transaction(fn: (tx: any) => Promise<any>) { await fn(txMarker); throw prismaError('P2028', 'Transaction already closed') } }
    await assert.rejects(runInteractiveTransaction(client, async tx => { runs.push(tx === txMarker ? 'transaction' : 'step by step') }), (e: any) => e instanceof TransactionUnavailableError)
    assert.deepEqual(runs, ['transaction'], 'ran once, inside the transaction only')
  })

  it('a transaction that cannot start is tried again, then works', async () => {
    const client = fakeClient(async (attempt, _o, run) => { if (attempt < 2) throw cannotStart(); return run() })
    // The first refusal also drops the longer limit; the next attempts use the default one.
    assert.equal(await runInteractiveTransaction(client, async tx => tx.isTx ? 'in a transaction' : 'outside', { timeout: 10_000 }), 'in a transaction')
    assert.equal(client.calls.length, 3)
  })

  it('when no transaction can start at all: "try again", nothing runs, and others fail at once for a few seconds', async () => {
    let runs = 0
    const client = fakeClient(async () => { throw cannotStart() })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }, { timeout: 10_000 }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(runs, 0)
    const counting = fakeClient(async (_a, _o, run) => run())
    await assert.rejects(runInteractiveTransaction(counting, async () => { runs++ }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(counting.calls.length, 0, 'not even tried during the fail-fast window')
    resetTransactionState()
    await runInteractiveTransaction(counting, async () => { runs++ })
    assert.equal(runs, 1)
  })

  it('a write conflict that keeps losing ends in "try again", not in a half-written result', async () => {
    let runs = 0
    const client = fakeClient(async (_a, _o, run) => { await run(); throw prismaError('P2034', 'Write conflict') })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(runs, 3)
  })

  it('does not run the work again when only the commit answer was lost', async () => {
    let runs = 0
    const client = fakeClient(async (_a, _o, run) => { await run(); throw prismaError('P5006', 'Unknown server error') })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }), /Unknown server error/)
    assert.equal(runs, 1)
  })

  it('retries a write conflict in a new transaction', async () => {
    let runs = 0
    const client = fakeClient(async (attempt, _o, run) => { await run(); if (attempt === 0) throw prismaError('P2034', 'Write conflict'); return 'ok' })
    assert.equal(await runInteractiveTransaction(client, async () => { runs++; return 'ok' }), 'ok')
    assert.equal(runs, 2)
  })

  it('drops the longer limit if the database refuses it, then keeps using the default', async () => {
    const client = fakeClient(async (attempt, options, run) => { if (options.timeout) throw prismaError('P5011', 'Invalid timeout'); return run() })
    await runInteractiveTransaction(client, async () => 'ok')
    await runInteractiveTransaction(client, async () => 'ok')
    assert.deepEqual(client.calls.map(o => o.timeout), [15_000, undefined, undefined])
  })
})
