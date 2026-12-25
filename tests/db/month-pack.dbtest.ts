import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The month-end pack on a real PostgreSQL (docs/month-end-pack-2026-12.md): who owes what as it stood at the month's
// end (a later payment or void does not change it), and the month's sale in its profit and loss. Uses a month long past
// that no other test writes into; it checks this file's own customer and supplier, not the totals.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `MP${Date.now()}`
const MONTH = '2004-05'
let db: any, ar: typeof import('@/lib/receivables-server'), pay: typeof import('@/lib/payables-server'), mp: typeof import('@/lib/month-pack')
let actor: { id: string }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); pay = await import('@/lib/payables-server'); mp = await import('@/lib/month-pack')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Pack test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('month-end pack', () => {
  it('shows who owed what at the month\'s end, whatever happened after', async () => {
    const name = `Pack Customer ${stamp}`
    const userId = (await db.user.create({ data: { email: `${stamp.toLowerCase()}-c@example.com`, name, role: 'CUSTOMER', passwordHash: 'x' } })).id
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: `${MONTH}-10`, dueOn: `${MONTH}-20`, lines: [{ description: 'Boxes', quantity: 1, unitPrice: 31_400 }] })
    const voidable = (await ar.createInvoice(actor, { userId, issuedOn: `${MONTH}-12`, lines: [{ description: 'Cups', quantity: 1, unitPrice: 1_000 }] })).invoice
    const supplier = `Pack Supplier ${stamp}`
    await pay.createBill(actor, { supplierName: supplier, issuedOn: `${MONTH}-15`, dueOn: `${MONTH}-30`, lines: [{ description: 'Stock', quantity: 2, unitCost: 4_500 }] })
    // After the month: paid in part, the small invoice voided. Neither changes the month's pack.
    await ar.recordCustomerPayment(actor, { userId, amount: 10_000, method: 'BANK_TRANSFER', clientRef: `${stamp}-pay` })
    await ar.voidInvoice(actor, voidable.id, 'Entered twice')

    const { input, file } = await mp.monthPack(MONTH)
    const c = input.customers.find(x => x.name === name)!
    assert.equal(c.owed, 32_400, 'both invoices, before the payment and the void')
    assert.equal(c.overdue, 31_400, 'the first was due on the 20th, the second not yet by the 31st')
    const s = input.suppliers.find(x => x.name === supplier)!
    assert.equal(s.owed, 9_000)
    assert.equal(input.to, '2004-05-31')
    assert.ok(input.journal.some(j => j.memo.includes(invoice.number)), 'the invoice is in the month\'s journal')
    const text = Buffer.from(file).toString('utf8')
    assert.ok(text.includes(name) && text.includes(supplier), 'both are in the file')
    // Today the same customer owes less: the pack for a month is not today's list.
    assert.equal((await ar.customerStatement(userId)).owed, 32_400 - 10_000 - 1_000)
  })

  it('refuses a month that has not started, and a bad month', async () => {
    await assert.rejects(mp.monthPack('2999-01'), /has not started/)
    await assert.rejects(mp.monthPack('2026-13'), /Choose a month/)
  })
})
