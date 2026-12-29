import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// VAT on invoices, quotes, repeat invoices and supplier bills, into the books and the VAT summary, on a real PostgreSQL
// (docs/vat-summary-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `VAT${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), pay: typeof import('@/lib/payables-server'), qs: typeof import('@/lib/quotes-server'), rep: typeof import('@/lib/repeat-invoices'), sync: typeof import('@/lib/accounting-sync'), books: typeof import('@/lib/accounting-server')
let actor: { id: string }
let n = 0
const today = () => new Date().toISOString().slice(0, 10)
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `VAT ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const posted = async (documentKey: string) => {
  const lines = await db.journalLine.findMany({ where: { entry: { documentKey } }, include: { account: { select: { systemKey: true } } } })
  const out: Record<string, number> = {}
  for (const l of lines) out[l.account.systemKey] = (out[l.account.systemKey] ?? 0) + l.debit - l.credit
  return out
}
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e) } } }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); pay = await import('@/lib/payables-server'); qs = await import('@/lib/quotes-server'); rep = await import('@/lib/repeat-invoices')
  sync = await import('@/lib/accounting-sync'); books = await import('@/lib/accounting-server')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'VAT test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('VAT', () => {
  it('an invoice with 11% VAT: the customer owes the total; the books split sales and Tax collected; the summary counts it', async () => {
    const userId = await newCustomer()
    const before = await books.vatRows(today(), today())
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: today(), vatPercent: '11', lines: [{ description: 'Boxes', quantity: 2, unitPrice: 5000 }] })
    assert.deepEqual([invoice.total, invoice.vatBps, invoice.vatAmount], [11100, 1100, 1100])
    assert.equal((await db.customerAccountEntry.findFirst({ where: { invoiceId: invoice.id, type: 'CHARGE' } })).amount, 11100)
    await sync.syncBooks({ full: true })
    assert.deepEqual(await posted(`invoice:${invoice.id}`), { receivable: 11100, sales: -10000, tax: -1100 })
    const after = await books.vatRows(today(), today())
    const tax = (rows: typeof after) => rows.filter(r => r.account === 'tax' && r.source === 'customer_invoice').reduce((s, r) => s + r.credit - r.debit, 0)
    assert.equal(tax(after) - tax(before), 1100)
  })

  it('a supplier bill with VAT: the supplier is owed the total; the VAT goes to VAT to reclaim', async () => {
    const bill = await pay.createBill(actor, { supplierName: `${stamp} Supplies`, issuedOn: today(), vatAmount: 220, lines: [{ description: 'Transport', quantity: 1, unitCost: 2000 }] })
    assert.deepEqual([bill.total, bill.vatAmount], [2220, 220])
    await sync.syncBooks({ full: true })
    assert.deepEqual(await posted(`bill:${bill.id}`), { supplier_costs: 2000, vat_input: 220, payable: -2220 })
    assert.match((await refusal(pay.createBill(actor, { supplierName: `${stamp} Supplies`, issuedOn: today(), vatAmount: -5, lines: [{ description: 'X', quantity: 1, unitCost: 100 }] })))!.message, /The VAT must be between/)
  })

  it('a quote and a repeat invoice carry their VAT into the invoices they make', async () => {
    const userId = await newCustomer()
    const q = await qs.createQuote(actor, { userId, issuedOn: today(), vatPercent: 11, lines: [{ description: 'Tea', quantity: 1, unitPrice: 20000 }] })
    assert.deepEqual([q.total, q.vatAmount], [22200, 2200])
    const { invoice } = await qs.acceptQuote(q.id, actor)
    assert.deepEqual([invoice.total, invoice.vatBps, invoice.vatAmount], [22200, 1100, 2200])
    const tomorrow = new Date(Date.now() + 86_400_000)
    const start = tomorrow.getUTCDate() > 28 ? new Date(Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, 1)) : tomorrow
    const r = await rep.createRepeatInvoice(actor, { userId, startOn: start.toISOString().slice(0, 10), everyMonths: 1, sendEmail: false, vatPercent: '11', lines: [{ description: 'Monthly', quantity: 1, unitPrice: 3000 }] })
    assert.deepEqual([r.total, r.vatAmount], [3330, 330])
    await rep.issueDueRepeatInvoices(new Date(r.nextOn.getTime() + 3_600_000), 'https://s.example.com', [r.id])
    const made = await db.customerInvoice.findFirst({ where: { clientRef: { startsWith: `repeat:${r.id}:` } } })
    assert.deepEqual([made.total, made.vatAmount], [3330, 330])
  })

  it('the database keeps it: VAT below the total and fixed once saved', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: today(), vatPercent: '11', lines: [{ description: 'Boxes', quantity: 1, unitPrice: 1000 }] })
    await assert.rejects(db.customerInvoice.update({ where: { id: invoice.id }, data: { vatAmount: 0 } }), /cannot change/)
    await assert.rejects(db.$executeRaw`INSERT INTO "CustomerQuote" ("id","number","userId","currency","total","issuedOn","validUntil","vatAmount") VALUES (${`q_${stamp}`}, ${`QX-${stamp}`}, ${userId}, 'USD', 100, now(), now(), 100)`, /vat_range/)
  })
})
