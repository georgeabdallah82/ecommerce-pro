import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The cash forecast's items from the shop's records, on a real PostgreSQL (docs/cash-forecast-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `CF${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), pay: typeof import('@/lib/payables-server'), rep: typeof import('@/lib/repeat-invoices'), fc: typeof import('@/lib/cash-forecast-server')
let actor: { id: string }
const DAY = 86_400_000
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); pay = await import('@/lib/payables-server'); rep = await import('@/lib/repeat-invoices'); fc = await import('@/lib/cash-forecast-server')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Forecast test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('the cash forecast from the records', () => {
  it('a customer\'s invoice on its due date, a supplier bill on its due date, a repeat invoice by the customer\'s terms', async () => {
    const userId = (await db.user.create({ data: { email: `${stamp.toLowerCase()}c@example.com`, name: `${stamp} Customer`, role: 'CUSTOMER', passwordHash: 'x' } })).id
    const now = Date.now()
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: ymd(now), dueOn: ymd(now + 14 * DAY), lines: [{ description: 'Boxes', quantity: 1, unitPrice: 7777 }] })
    const bill = await pay.createBill(actor, { supplierName: `${stamp} Supplier`, issuedOn: ymd(now), dueOn: ymd(now + 21 * DAY), lines: [{ description: 'Stock', quantity: 1, unitCost: 4321 }] })
    let start = new Date(now + 2 * DAY); if (start.getUTCDate() > 28) start = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
    await rep.createRepeatInvoice(actor, { userId, startOn: ymd(start.getTime()), everyMonths: 1, sendEmail: false, lines: [{ description: 'Monthly', quantity: 1, unitPrice: 1111 }] })
    const f = await fc.cashForecast(new Date(now))
    const items = f.weeks.flatMap(w => w.items.map(i => ({ ...i, week: w.start })))
    const inv = items.find(i => i.label.includes(invoice.number))
    assert.ok(inv, 'the invoice is expected in')
    assert.deepEqual([inv!.kind, inv!.amount, inv!.date], ['customer', 7777, invoice.dueOn.toISOString().slice(0, 10)])
    const b = items.find(i => i.label.includes(bill.number))
    assert.deepEqual([b!.kind, b!.amount, b!.date], ['bill', 4321, ymd(now + 21 * DAY)])
    const repeats = items.filter(i => i.kind === 'repeat' && i.label.startsWith(`${stamp} Customer`))
    assert.ok(repeats.length >= 2, 'monthly repeats over 12 weeks')
    assert.equal(repeats[0].date, ymd(start.getTime() + 30 * DAY), 'paid by the customer\'s terms (30 days)')
    const w0 = f.weeks[0]
    assert.equal(w0.closing, f.opening + w0.in - w0.out)
    assert.equal(f.weeks[f.weeks.length - 1].closing, f.opening + f.totalIn - f.totalOut)
  })
})
