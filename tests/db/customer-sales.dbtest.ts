import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Reports > Customers from the shop's records, on a real PostgreSQL (docs/sales-by-customer-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `CS${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), cs: typeof import('@/lib/customer-sales-server')
let actor: { id: string }
// A month long past that no other test writes into; the totals are still checked as before/after differences.
const since = new Date('2003-07-01T00:00:00Z'), until = new Date('2003-08-01T00:00:00Z')

const user = async (name: string) => (await db.user.create({ data: { email: `${stamp.toLowerCase()}-${name}@example.com`, name: `${name} ${stamp}`, role: 'CUSTOMER', passwordHash: 'x' } })).id
let n = 0
const order = (p: { userId?: string | null; email?: string; grandTotal: number; createdAt: string; status?: string; refunded?: number }) => db.order.create({ data: {
  orderNumber: `${stamp}-${++n}`, userId: p.userId ?? null, email: p.email ?? '', subtotal: p.grandTotal, grandTotal: p.grandTotal, currency: 'USD', status: p.status ?? 'DELIVERED',
  shippingAddressJson: '{}', createdAt: new Date(`${p.createdAt}T12:00:00Z`),
  ...(p.refunded ? { paymentTransactions: { create: { provider: 'manual', status: 'partially_refunded', amount: p.refunded, currency: 'USD' } } } : {}),
} })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); cs = await import('@/lib/customer-sales-server')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Customer report test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('sales by customer from the records', () => {
  it('adds each customer\'s orders and invoices in the dates, tells new from returning, and shows what they owe', async () => {
    const before = await cs.customerSalesReport({ since, until })
    const regular = await user('regular'), fresh = await user('fresh')
    await order({ userId: regular, grandTotal: 999, createdAt: '2002-06-01' })
    await order({ userId: regular, grandTotal: 4000, createdAt: '2003-07-05', refunded: 500 })
    await order({ userId: regular, grandTotal: 1000, createdAt: '2003-07-20', status: 'CANCELLED' })
    await order({ userId: fresh, grandTotal: 2500, createdAt: '2003-07-07' })
    const guest = `${stamp.toLowerCase()}-guest@example.com`
    await order({ email: guest.toUpperCase(), grandTotal: 700, createdAt: '2003-07-08' })
    await order({ email: guest, grandTotal: 300, createdAt: '2003-07-09' })
    await order({ grandTotal: 1200, createdAt: '2003-07-10' })
    await ar.createInvoice(actor, { userId: regular, issuedOn: '2003-07-12', dueOn: '2003-07-26', lines: [{ description: 'Boxes', quantity: 1, unitPrice: 10000 }] })

    const r = await cs.customerSalesReport({ since, until })
    const row = (key: string) => r.rows.find(x => x.key === key)!
    const reg = row(`u:${regular}`)
    assert.equal(reg.orders, 1)
    assert.equal(reg.orderSales, 3500)
    assert.equal(reg.invoiced, 10000)
    assert.equal(reg.total, 13500)
    assert.equal(reg.isNew, false, 'bought before these dates')
    assert.equal(reg.owes, 10000)
    assert.equal(reg.lastOn, '2003-07-12')
    assert.equal(row(`u:${fresh}`).isNew, true)
    const g = row(`e:${guest}`)
    assert.equal(g.orders, 2, 'the same guest whatever the case of the email')
    assert.equal(g.isNew, true)
    // Totals move by exactly this test's sales (the month is kept for this file).
    assert.equal(row('walkin').total - (before.rows.find(x => x.key === 'walkin')?.total ?? 0), 1200)
    assert.equal(r.totals.total - before.totals.total, 13500 + 2500 + 1000 + 1200)
    assert.equal(r.totals.customers - before.totals.customers, 3)
  })
})
