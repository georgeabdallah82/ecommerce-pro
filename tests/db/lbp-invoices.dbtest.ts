import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Invoices in Lebanese pounds on a real PostgreSQL (docs/lbp-invoices-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// The exchange rate is shared with the POS tests running alongside: this file never sets one that could win. If the
// database has none at all, it adds one dated in 2000, which any real rate replaces, and removes it afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `LB${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), doc: typeof import('@/lib/invoice-doc'), lbp: typeof import('@/lib/lbp-invoice'), rep: typeof import('@/lib/repeat-invoices')
let actor: { id: string }, addedRate: string | null = null
let n = 0
const today = () => new Date().toISOString().slice(0, 10)
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Pounds ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code } } }
const owedOn = async (userId: string, invoiceId: string) => (await ar.customerStatement(userId)).invoices.find((i: { id: string }) => i.id === invoiceId)!.open

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); doc = await import('@/lib/invoice-doc'); lbp = await import('@/lib/lbp-invoice'); rep = await import('@/lib/repeat-invoices')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Pounds test', role: 'ADMIN', passwordHash: 'x' } })).id }
  if (!(await db.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } } }))) addedRate = (await db.posExchangeRate.create({ data: { lbpPerUsd: 89_500, effectiveAt: new Date('2000-01-01T00:00:00Z'), setById: actor.id, note: `test ${stamp}` } })).id
})
after(async () => { if (addedRate) await db.posExchangeRate.deleteMany({ where: { id: addedRate } }) })

describe('invoices in pounds', () => {
  it('fixes the rate on the invoice, shows pounds, and the pounds shown pay it off exactly', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: today(), vatPercent: '11', inLbp: true, lines: [{ description: 'Tea', quantity: 3, unitPrice: 1999 }] })
    assert.ok(Number.isInteger(invoice.lbpRate) && invoice.lbpRate! >= 1000)
    const d = await doc.invoiceDocument(invoice.id)
    const amounts = lbp.lbpAmounts({ rate: d.lbpRate!, subtotal: d.subtotal, vatAmount: d.vatAmount, credited: 0, paid: 0, due: d.due })
    assert.equal(amounts.total, amounts.subtotal + amounts.vat)
    assert.equal(amounts.due, amounts.total)
    const html = doc.invoiceHtml(d)
    assert.ok(html.includes(lbp.lbpText(amounts.total)), 'the total in pounds')
    assert.ok(html.includes(lbp.lbpText(lbp.lbpOf(1999, d.lbpRate!))), 'line prices in pounds')
    assert.match(html, /Amounts in Lebanese pounds at [\d,]+ LBP per USD, fixed on/)
    // Part in pounds, then the rest: nothing left over, not even a cent.
    const half = Math.round(amounts.total / 2)
    await ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: half, invoiceId: invoice.id, clientRef: `${stamp}-${++n}-a` })
    const left = await owedOn(userId, invoice.id)
    assert.equal(left, invoice.total - lbp.centsOfLbp(half, d.lbpRate!))
    const rest = lbp.lbpAmounts({ rate: d.lbpRate!, subtotal: d.subtotal, vatAmount: d.vatAmount, credited: 0, paid: invoice.total - left, due: left }).due
    await ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: rest, invoiceId: invoice.id, clientRef: `${stamp}-${++n}-b` })
    assert.equal(await owedOn(userId, invoice.id), 0)
    const entries = await db.customerAccountEntry.findMany({ where: { userId, type: 'PAYMENT' } })
    assert.ok(entries.every((e: any) => e.method === 'CASH_LBP' && e.rate === d.lbpRate && e.invoiceId === invoice.id && e.lbp > 0))
    assert.ok(await db.auditLog.findFirst({ where: { entityId: entries[0].id, action: 'receivables.payment_recorded' } }))
  })

  it('a rate changed since the screen showed it is refused; no rate, no invoice in pounds is not this database', async () => {
    const userId = await newCustomer()
    const e = await refusal(ar.createInvoice(actor, { userId, issuedOn: today(), inLbp: true, lbpRate: 1, lines: [{ description: 'Tea', quantity: 1, unitPrice: 500 }] }))
    assert.equal(e?.code, 'RATE_CHANGED')
    assert.equal(await db.customerInvoice.count({ where: { userId } }), 0)
    // Not in pounds: no rate stored.
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: today(), lines: [{ description: 'Tea', quantity: 1, unitPrice: 500 }] })
    assert.equal(invoice.lbpRate, null)
    assert.match((await refusal(ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: 10000, invoiceId: invoice.id, clientRef: `${stamp}-${++n}-c` })))!.message, /not in pounds/)
  })

  it('pounds for no particular invoice use today\'s rate, which the screen must confirm; more than owed is refused; a retry records once', async () => {
    const userId = await newCustomer()
    await ar.createInvoice(actor, { userId, issuedOn: today(), lines: [{ description: 'Tea', quantity: 1, unitPrice: 1000 }] })
    assert.equal((await refusal(ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: 10000, rate: 1, clientRef: `${stamp}-${++n}-d` })))?.code, 'RATE_CHANGED')
    const rate = (await db.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }] })).lbpPerUsd
    assert.match((await refusal(ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: lbp.lbpOf(1001, rate), rate, clientRef: `${stamp}-${++n}-e` })))!.message, /more than/)
    const clientRef = `${stamp}-${++n}-f`
    const [x, y] = await Promise.all([1, 2].map(() => ar.recordCustomerPayment(actor, { userId, method: 'CASH_LBP', lbp: lbp.lbpOf(400, rate), rate, clientRef })))
    assert.equal(x.entry.id, y.entry.id)
    assert.equal(await db.customerAccountEntry.count({ where: { userId, type: 'PAYMENT' } }), 1)
  })

  it('a repeat invoice in pounds takes the rate in force on its day', async () => {
    const userId = await newCustomer()
    const day = new Date(); day.setUTCDate(Math.min(day.getUTCDate(), 28))
    const startOn = day.toISOString().slice(0, 10)
    if (startOn < today()) return // the 29th to the 31st: no repeat can start today; covered on the other days
    const r = await rep.createRepeatInvoice(actor, { userId, startOn, everyMonths: 1, sendEmail: false, inLbp: true, lines: [{ description: 'Rent', quantity: 1, unitPrice: 25000 }] })
    assert.equal(r.inLbp, true)
    await rep.issueDueRepeatInvoices(new Date(), 'http://127.0.0.1', [r.id])
    const inv = await db.customerInvoice.findFirst({ where: { userId } })
    assert.ok(inv.lbpRate >= 1000)
  })
})
