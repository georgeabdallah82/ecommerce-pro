import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The activity log's clean-up keeps money records for 10 years (lib/audit-retention.ts), on a real PostgreSQL.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/audit-retention.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RET${Date.now().toString(36)}`
let db: any, retention: typeof import('@/lib/audit-retention')
before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  retention = await import('@/lib/audit-retention')
})

describe('activity log clean-up', () => {
  it('removes ordinary entries after a year, keeps money records for 10 years', async () => {
    const at = (days: number) => new Date(Date.now() - days * 86_400_000)
    const make = (action: string, days: number) => db.auditLog.create({ data: { action, entity: 'Test', entityId: stamp, createdAt: at(days) } })
    const old = await make('product.updated', 400)
    const recent = await make('product.updated', 30)
    const bill = await make('payables.bill_created', 400)
    const month = await make('accounting.month_closed', 3000)
    const ancient = await make('approvals.approved', 3700)
    await retention.pruneAuditLog()
    const left = new Set((await db.auditLog.findMany({ where: { entityId: stamp }, select: { id: true } })).map((r: any) => r.id))
    assert.ok(!left.has(old.id), 'an ordinary entry over a year old goes')
    assert.ok(left.has(recent.id))
    assert.ok(left.has(bill.id) && left.has(month.id), 'money records stay past a year')
    assert.ok(!left.has(ancient.id), 'and go after 10 years')
  })
})
