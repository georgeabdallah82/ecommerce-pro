import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Credit notes on a real PostgreSQL (docs/credit-notes-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `CN${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), cn: typeof import('@/lib/credit-notes'), online: typeof import('@/lib/invoice-online'), doc: typeof import('@/lib/invoice-doc'), sync: typeof import('@/lib/accounting-sync'), accounts: typeof import('@/lib/pos-accounts')
let actor: { id: string }
let n = 0
const today = () => new Date().toISOString().slice(0, 10)
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Credit ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const invoiceFor = async (userId: string, cents: number, vatPercent?: string) => (await ar.createInvoice(actor, { userId, issuedOn: today(), vatPercent, lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] })).invoice
const line = (cents: number, description = 'Price corrected') => [{ description, quantity: 1, unitPrice: cents }]
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code } } }
const pay = (userId: string, cents: number) => ar.recordCustomerPayment(actor, { userId, amount: cents, method: 'BANK_TRANSFER', clientRef: `${stamp}-${++n}-pay` })
const posted = async (documentKey: string) => {
  const lines = await db.journalLine.findMany({ where: { entry: { documentKey } }, include: { account: { select: { systemKey: true } } } })
  const out: Record<string, number> = {}
  for (const l of lines) out[l.account.systemKey] = (out[l.account.systemKey] ?? 0) + l.debit - l.credit
  return out
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); cn = await import('@/lib/credit-notes'); online = await import('@/lib/invoice-online'); doc = await import('@/lib/invoice-doc'); sync = await import('@/lib/accounting-sync'); accounts = await import('@/lib/pos-accounts')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Credit test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('credit notes', () => {
  it('on an unpaid invoice: numbered, takes that much off what is owed on it; at most what is left to credit', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 10000)
    assert.match((await refusal(cn.createCreditNote(actor, inv.id, { lines: line(1000), reason: '' })))!.message, /Say why/)
    const { creditNote } = await cn.createCreditNote(actor, inv.id, { lines: line(3000), reason: 'Two boxes damaged' })
    assert.match(creditNote.number, /^CN-\d{5}$/)
    const entry = await db.customerAccountEntry.findFirst({ where: { clientRef: `cn:${creditNote.id}` } })
    assert.deepEqual([entry.type, entry.amount, entry.invoiceId], ['CREDIT_NOTE', -3000, inv.id])
    assert.equal(await online.openOnInvoice(db, inv), 7000)
    assert.equal(await cn.creditableOn(inv.id), 7000)
    assert.equal((await refusal(cn.createCreditNote(actor, inv.id, { lines: line(8000), reason: 'Too much' })))?.code, 'MORE_THAN_INVOICE')
    const d = await doc.invoiceDocument(inv.id)
    assert.deepEqual([d.credited, d.paid, d.due], [3000, 0, 7000])
    assert.match(doc.invoiceHtml(d), /<td>Credited<\/td><td class="num">&minus;USD 30\.00/)
    // Credited: the invoice can no longer be voided (correct it with credit notes instead).
    assert.equal((await refusal(ar.voidInvoice(actor, inv.id, 'Wrong')))?.code, 'INVOICE_CREDITED')
  })

  it('on a paid invoice: the customer has credit, or it is given back now (at most their credit)', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 10000)
    await pay(userId, 10000)
    assert.equal((await refusal(cn.createCreditNote(actor, inv.id, { lines: line(4000), reason: 'Returned', payoutMethod: 'CASH', payoutAmount: 5000 })))?.code, 'MORE_THAN_CREDIT')
    const { creditNote } = await cn.createCreditNote(actor, inv.id, { lines: line(4000), reason: 'Returned', payoutMethod: 'CASH' })
    assert.deepEqual([creditNote.payoutMethod, creditNote.payoutAmount], ['CASH', 4000])
    assert.equal(await accounts.accountBalance(db, userId), 0, 'credited 40, given back 40')
    const { creditNote: kept } = await cn.createCreditNote(actor, inv.id, { lines: line(1000), reason: 'Goodwill' })
    assert.equal(kept.payoutAmount, 0)
    assert.equal(await accounts.accountBalance(db, userId), -1000, '10.00 of credit')
    await sync.syncBooks({ full: true })
    assert.deepEqual(await posted(`creditnote:${creditNote.id}`), { sales: 4000, receivable: -4000 })
    const payout = await db.customerAccountEntry.findFirst({ where: { clientRef: `cnpay:${creditNote.id}` } })
    assert.deepEqual(await posted(`acctpayout:${payout.id}`), { receivable: 4000, cash: -4000 })
  })

  it('nothing to give back while the customer still owes', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 5000)
    assert.equal((await refusal(cn.createCreditNote(actor, inv.id, { lines: line(1000), reason: 'Discount', payoutMethod: 'CARD' })))?.code, 'NOTHING_TO_PAY_OUT')
  })

  it('at the invoice\'s VAT rate: the VAT goes back off Tax collected', async () => {
    const userId = await newCustomer()
    const inv = await invoiceFor(userId, 10000, '11')
    const { creditNote } = await cn.createCreditNote(actor, inv.id, { lines: line(10000), reason: 'Cancelled order' })
    assert.deepEqual([creditNote.total, creditNote.vatAmount, creditNote.vatBps], [11100, 1100, 1100])
    assert.equal(await online.openOnInvoice(db, inv), 0)
    await sync.syncBooks({ full: true })
    assert.deepEqual(await posted(`creditnote:${creditNote.id}`), { sales: 10000, tax: 1100, receivable: -11100 })
  })

  it('refused on a voided invoice; a retried save makes one; the database keeps it as saved', async () => {
    const userId = await newCustomer()
    const voided = await invoiceFor(userId, 2000)
    await ar.voidInvoice(actor, voided.id, 'Wrong customer')
    assert.equal((await refusal(cn.createCreditNote(actor, voided.id, { lines: line(500), reason: 'Price' })))?.code, 'INVOICE_VOIDED')
    const inv = await invoiceFor(userId, 2000)
    const a = await cn.createCreditNote(actor, inv.id, { lines: line(500), reason: 'Price', clientRef: `${stamp}-retry` })
    const b = await cn.createCreditNote(actor, inv.id, { lines: line(500), reason: 'Price', clientRef: `${stamp}-retry` })
    assert.equal(b.creditNote.id, a.creditNote.id)
    assert.equal(b.replay, true)
    await assert.rejects(db.creditNote.update({ where: { id: a.creditNote.id }, data: { reason: 'changed' } }), /never changed or deleted/)
    await assert.rejects(db.creditNote.delete({ where: { id: a.creditNote.id } }), /never changed or deleted/)
  })
})
