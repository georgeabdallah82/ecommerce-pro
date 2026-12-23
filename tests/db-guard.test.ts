import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { guardWrites, unsafeFilter } from './db/guard'

// tests/db/guard.ts: a cleanup with a filter value that was never set must fail, not delete every row.
const fake = () => {
  const calls: string[] = []
  const model = (name: string) => ({
    deleteMany: async (a: any) => { calls.push(`${name}.deleteMany ${JSON.stringify(a)}`); return { count: 0 } },
    updateMany: async (a: any) => { calls.push(`${name}.updateMany ${JSON.stringify(a)}`); return { count: 0 } },
    findMany: async () => [],
  })
  return { calls, client: { user: model('user'), order: model('order'), $transaction: async (fn: any) => fn('tx') } }
}

describe('tests/db/guard', () => {
  it('refuses a missing, empty or undefined filter, anywhere in it', () => {
    assert.match(unsafeFilter({})!, /no filter/)
    assert.match(unsafeFilter({ where: {} })!, /empty filter/)
    assert.match(unsafeFilter({ where: { id: undefined } })!, /where\.id is undefined/)
    assert.match(unsafeFilter({ where: { userId: { in: ['a', undefined] } } })!, /where\.userId\.in\[1\]/)
    assert.match(unsafeFilter({ where: { OR: [{ id: 'a' }, { email: undefined }] } })!, /where\.OR\[1\]\.email/)
  })
  it('lets a named filter through, an empty list included (it matches nothing)', () => {
    assert.equal(unsafeFilter({ where: { id: 'u1' } }), null)
    assert.equal(unsafeFilter({ where: { id: { in: [] } } }), null)
    assert.equal(unsafeFilter({ where: { createdAt: { lt: new Date() } } }), null)
  })
  it('the wrapped client refuses before reaching the database, and passes everything else through', async () => {
    const { calls, client } = fake()
    const db = guardWrites(client)
    const cashier: { id: string } | undefined = undefined
    await assert.rejects(async () => db.user.deleteMany({ where: { id: (cashier as any)?.id } }), /Refused user\.deleteMany: where\.id is undefined/)
    await assert.rejects(async () => db.order.updateMany({ where: {}, data: { status: 'X' } }), /Refused order\.updateMany: an empty filter/)
    assert.deepEqual(calls, [])
    await db.user.deleteMany({ where: { id: { in: ['u1'] } } })
    assert.deepEqual(await db.user.findMany(), [])
    assert.equal(await db.$transaction(async (tx: string) => tx), 'tx')
    assert.equal(calls.length, 1)
  })
  it('every real-database test uses it', () => {
    for (const f of readdirSync('tests/db').filter(f => f.endsWith('.dbtest.ts'))) {
      const s = readFileSync(`tests/db/${f}`, 'utf8')
      assert.match(s, /import \{ guardWrites \} from '\.\/guard'/, f)
      assert.match(s, /db = guardWrites\((db|prisma\.db)\)/, f)
    }
  })
})
