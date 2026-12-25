import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Customer invoices and receivables (lib/receivables-server.ts, docs/erp-receivables-2026-12.md), on a real
// PostgreSQL: numbering, retries, due dates from terms, voiding (once, and not once paid), write-offs, the database's own
// refusal to delete or rewrite, closed months, the books, and the one-a-day reminder.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/receivables.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
delete process.env.RESEND_API_KEY // no email leaves a test

const stamp = `RCV${Date.now().toString(36)}`
const CLOSED = '2002-03' // a month no other test uses
let db: any, ar: typeof import('@/lib/receivables-server'), accounts: typeof import('@/lib/pos-accounts'), sync: typeof import('@/lib/accounting-sync')
let actor = { id: '' }
let n = 0
const newCustomer = async (extra: Record<string, unknown> = {}) => {
  n++
  return (await db.user.create({ data: { email: `${stamp.toLowerCase()}${n}@example.com`, name: `Receivable ${n}`, role: 'CUSTOMER', passwordHash: 'x', phone: '03 123 456', ...extra } })).id as string
}
const line = (unitPrice: number, quantity = 1) => ({ description: 'Wholesale boxes', quantity, unitPrice })
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
const balance = (userId: string) => accounts.accountBalance(db, userId)

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); accounts = await import('@/lib/pos-accounts'); sync = await import('@/lib/accounting-sync')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Receivables test', role: 'ADMIN', passwordHash: 'x' } })).id }
})
after(async () => { await db.accountingPeriodClose.deleteMany({ where: { month: CLOSED } }) })

describe('invoices', () => {
  it('an invoice gets the next number, a due date from the customer\'s terms, a charge on the account and its log entry', async () => {
    const userId = await newCustomer()
    await ar.saveTermsDays(actor, userId, 15)
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: '2026-12-01', lines: [line(2500, 4), line(1000)] })
    const { invoice: next } = await ar.createInvoice(actor, { userId, issuedOn: '2026-12-02', dueOn: '2027-01-31', lines: [line(100)] })
    assert.match(invoice.number, /^INV-\d{5}$/)
    // Later numbers are higher. Not necessarily +1: other test files running at the same time make invoices too.
    assert.ok(Number(next.number.slice(4)) > Number(invoice.number.slice(4)))
    assert.equal(invoice.total, 11000)
    assert.equal(invoice.dueOn.toISOString().slice(0, 10), '2026-12-16')
    assert.equal(next.dueOn.toISOString().slice(0, 10), '2027-01-31')
    const charge = await db.customerAccountEntry.findFirst({ where: { invoiceId: invoice.id } })
    assert.deepEqual([charge.type, charge.amount], ['CHARGE', 11000])
    assert.equal(await balance(userId), 11100)
    assert.ok(await db.auditLog.findFirst({ where: { entityId: invoice.id, action: 'receivables.invoice_created' } }))
    assert.ok(await db.auditLog.findFirst({ where: { entityId: userId, action: 'receivables.terms_set' } }))
  })

  it('a retried save (same clientRef, two at once) makes one invoice and one charge', async () => {
    const userId = await newCustomer()
    const clientRef = `${stamp}-retry`
    await Promise.all([1, 2].map(() => ar.createInvoice(actor, { userId, clientRef, lines: [line(700)] }).catch(() => null)))
    assert.equal(await db.customerInvoice.count({ where: { clientRef } }), 1)
    assert.equal(await balance(userId), 700)
  })

  it('refuses a staff account, no lines, a zero total, and a due date before the invoice date', async () => {
    const userId = await newCustomer()
    assert.equal((await refusal(ar.createInvoice(actor, { userId: actor.id, lines: [line(100)] })))?.status, 404)
    assert.match((await refusal(ar.createInvoice(actor, { userId, lines: [] })))!.message, /at least one line/)
    assert.match((await refusal(ar.createInvoice(actor, { userId, lines: [line(0)] })))!.message, /more than 0/)
    assert.match((await refusal(ar.createInvoice(actor, { userId, issuedOn: '2026-12-10', dueOn: '2026-12-01', lines: [line(100)] })))!.message, /before the invoice date/)
  })

  it('the database refuses deleting an invoice, rewriting its money, or changing an account entry\'s amount', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, lines: [line(900)] })
    assert.match((await refusal(db.customerInvoice.delete({ where: { id: invoice.id } })))!.message, /never deleted/)
    assert.match((await refusal(db.customerInvoice.update({ where: { id: invoice.id }, data: { total: 1 } })))!.message, /cannot change/)
    assert.match((await refusal(db.customerInvoiceLine.updateMany({ where: { invoiceId: invoice.id }, data: { quantity: 5, total: 4500 } })))!.message, /cannot be changed/)
    const entry = await db.customerAccountEntry.findFirst({ where: { invoiceId: invoice.id } })
    assert.match((await refusal(db.customerAccountEntry.update({ where: { id: entry.id }, data: { amount: 1 } })))!.message, /cannot change/)
  })

  it('no invoice dated in a month whose books are closed', async () => {
    const userId = await newCustomer()
    await db.accountingPeriodClose.create({ data: { month: CLOSED } })
    assert.match((await refusal(ar.createInvoice(actor, { userId, issuedOn: `${CLOSED}-15`, lines: [line(100)] })))!.message, new RegExp(`books for ${CLOSED} are closed`))
  })
})

describe('voiding', () => {
  it('a void takes the invoice off the account, once, with its log entry', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, lines: [line(4000)] })
    const voided = await ar.voidInvoice(actor, invoice.id, 'Entered twice')
    assert.ok(voided.voidedAt)
    assert.equal(await balance(userId), 0)
    assert.equal((await refusal(ar.voidInvoice(actor, invoice.id, 'Again')))?.status, 409)
    assert.match((await refusal(db.customerInvoice.update({ where: { id: invoice.id }, data: { notes: 'x' } })))!.message, /already voided/)
    assert.ok(await db.auditLog.findFirst({ where: { entityId: invoice.id, action: 'receivables.invoice_voided' } }))
    const st = await ar.customerStatement(userId)
    assert.equal(st.open.length, 0)
    assert.equal(st.invoices[0].voidReason, 'Entered twice')
  })

  it('an invoice the customer has paid towards cannot be voided', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, lines: [line(5000)] })
    await ar.recordCustomerPayment(actor, { userId, amount: 1000, method: 'BANK_TRANSFER', clientRef: `${stamp}-pay-void` })
    const r = await refusal(ar.voidInvoice(actor, invoice.id, 'Wrong customer'))
    assert.equal(r?.code, 'INVOICE_PAID')
    assert.equal(await balance(userId), 4000)
  })
})

describe('payments, write-offs and what is overdue', () => {
  it('payments pay the oldest charge first; the statement shows what is left and how late', async () => {
    const userId = await newCustomer()
    await ar.saveTermsDays(actor, userId, 0)
    const { invoice: old } = await ar.createInvoice(actor, { userId, issuedOn: '2026-09-01', dueOn: '2026-09-10', lines: [line(3000)] })
    const { invoice: recent } = await ar.createInvoice(actor, { userId, lines: [line(2000)] })
    const { replay } = await ar.recordCustomerPayment(actor, { userId, amount: 3500, method: 'CARD', clientRef: `${stamp}-pay-1` })
    assert.equal(replay, false)
    assert.equal((await ar.recordCustomerPayment(actor, { userId, amount: 3500, method: 'CARD', clientRef: `${stamp}-pay-1` })).replay, true)
    const st = await ar.customerStatement(userId)
    assert.equal(st.owed, 1500)
    assert.deepEqual(st.invoices.map(i => [i.number, i.open]).sort(), [[old.number, 0], [recent.number, 1500]].sort())
    assert.ok(await db.auditLog.findFirst({ where: { action: 'receivables.payment_recorded', metadataJson: { contains: userId } } }))
    // Pounds are taken in the admin too since docs/lbp-invoices-2026-12.md, but as pounds: a dollar amount alone is refused.
    assert.match((await refusal(ar.recordCustomerPayment(actor, { userId, amount: 100, method: 'CASH_LBP', clientRef: `${stamp}-pay-lbp` })))!.message, /Enter the pounds received/)
    assert.match((await refusal(ar.recordCustomerPayment(actor, { userId, amount: 100, method: 'WALLET', clientRef: `${stamp}-pay-wallet` })))!.message, /how the customer paid/)
    const list = await ar.loadReceivables()
    const row = list.rows.find(r => r.userId === userId)!
    assert.equal(row.owed, 1500)
  })

  it('a write-off is at most what is owed, and goes to Bad debts in the books', async () => {
    const userId = await newCustomer()
    await ar.createInvoice(actor, { userId, lines: [line(2500)] })
    assert.equal((await refusal(ar.writeOff(actor, userId, 2600, 'Moved abroad')))?.code, 'MORE_THAN_OWED')
    assert.match((await refusal(ar.writeOff(actor, userId, 100, '')))!.message, /Say why/)
    const entry = await ar.writeOff(actor, userId, 2500, 'Moved abroad')
    assert.deepEqual([entry.type, entry.amount], ['WRITE_OFF', -2500])
    assert.equal(await balance(userId), 0)
    assert.equal((await refusal(ar.writeOff(actor, userId, 1, 'Again')))?.code, 'NOTHING_OWED')
    await sync.syncBooks({ actorId: actor.id })
    const rows = await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" = $1 GROUP BY 1`, `writeoff:${entry.id}`)
    assert.deepEqual(Object.fromEntries(rows.map((r: any) => [r.k, r.net])), { bad_debts: 2500, receivable: -2500 })
  })

  it('an invoice posts to the books, and its void reverses it', async () => {
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, lines: [line(1800)] })
    await sync.syncBooks({ actorId: actor.id })
    const net = async () => Object.fromEntries((await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" = $1 GROUP BY 1`, `invoice:${invoice.id}`)).map((r: any) => [r.k, r.net]))
    assert.deepEqual(await net(), { receivable: 1800, sales: -1800 })
    await ar.voidInvoice(actor, invoice.id, 'Cancelled order')
    await sync.syncBooks({ actorId: actor.id })
    assert.deepEqual(await net(), { receivable: 0, sales: 0 })
  })
})

describe('reminders', () => {
  it('one email a day per customer, even when tapped twice at once; nobody owing gets none', async () => {
    const userId = await newCustomer()
    assert.equal((await refusal(ar.sendReminder(actor, userId)))?.code, 'NOTHING_OWED')
    await ar.createInvoice(actor, { userId, lines: [line(1200)] })
    const results = await Promise.all([1, 2].map(() => ar.sendReminder(actor, userId).then(r => ({ ok: r }), e => ({ err: e }))))
    assert.equal(results.filter((r: any) => r.ok).length, 1)
    assert.equal((results.find((r: any) => r.err) as any).err.code, 'REMINDED_TODAY')
    assert.equal(await db.auditLog.count({ where: { action: 'receivables.reminder_sent', entityId: userId } }), 1)
    const st = await ar.customerStatement(userId)
    assert.ok(st.reminder.lastSent)
    assert.match(st.reminder.whatsapp!, /^https:\/\/wa\.me\/9613123456\?text=/)
  })

  it('a customer signed in by phone (no real email) is told to use WhatsApp', async () => {
    const userId = await newCustomer({ email: `${stamp.toLowerCase()}x@phone.invalid` })
    await ar.createInvoice(actor, { userId, lines: [line(300)] })
    assert.equal((await refusal(ar.sendReminder(actor, userId)))?.code, 'NO_EMAIL')
  })
})

describe('the printable invoice', () => {
  it('shows what is paid and still due, following payments oldest first', async () => {
    const { invoiceDocument, invoiceHtml } = await import('@/lib/invoice-doc')
    const userId = await newCustomer()
    const { invoice } = await ar.createInvoice(actor, { userId, issuedOn: '2026-11-01', lines: [line(3000, 2)] })
    let d = await invoiceDocument(invoice.id)
    assert.deepEqual([d.total, d.paid, d.due], [6000, 0, 6000])
    await ar.recordCustomerPayment(actor, { userId, amount: 2500, method: 'BANK_TRANSFER', clientRef: `${stamp}-print-1` })
    d = await invoiceDocument(invoice.id)
    assert.deepEqual([d.paid, d.due], [2500, 3500])
    assert.match(invoiceHtml(d), /PART PAID/)
  })
})
