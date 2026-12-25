import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// What a signed-in customer sees of their invoices and quotes, on a real PostgreSQL
// (docs/customer-account-invoices-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `CAV${Date.now()}`
let db: any, ar: typeof import('@/lib/receivables-server'), view: typeof import('@/lib/customer-account-view'), qs: typeof import('@/lib/quotes-server'), online: typeof import('@/lib/invoice-online'), access: typeof import('@/lib/invoice-access')
let actor: { id: string }
let n = 0
const DAY = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Viewer ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const invoice = (userId: string, cents: number, issued: Date, due?: Date) => ar.createInvoice(actor, { userId, issuedOn: ymd(issued), dueOn: due ? ymd(due) : undefined, lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] }).then(r => r.invoice)

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); view = await import('@/lib/customer-account-view'); qs = await import('@/lib/quotes-server'); online = await import('@/lib/invoice-online'); access = await import('@/lib/invoice-access')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'View test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('the customer\'s invoices and quotes', () => {
  it('nothing with the shop: nothing to show', async () => {
    assert.equal(await view.customerAccountView(await newCustomer()), null)
  })

  it('what they owe, what is overdue, each invoice\'s state and its link; open quotes only', async () => {
    const userId = await newCustomer()
    const now = new Date()
    const late = await invoice(userId, 5000, new Date(now.getTime() - 40 * DAY), new Date(now.getTime() - 10 * DAY))
    const current = await invoice(userId, 3000, now)
    const paid = await invoice(userId, 2000, now)
    const voided = await invoice(userId, 1000, now)
    await ar.voidInvoice(actor, voided.id, 'Wrong')
    await db.customerAccountEntry.create({ data: { userId, type: 'PAYMENT', amount: -2000, currency: 'USD', method: 'CASH', invoiceId: paid.id, actorId: actor.id, clientRef: `${stamp}-${n}-p` } })
    await online.setInvoiceLink(actor, current.id, { on: false })
    const open = await qs.createQuote(actor, { userId, issuedOn: ymd(now), lines: [{ description: 'Tea', quantity: 1, unitPrice: 900 }] })
    const declined = await qs.createQuote(actor, { userId, issuedOn: ymd(now), lines: [{ description: 'Jars', quantity: 1, unitPrice: 500 }] })
    await qs.declineQuote(declined.id, null)
    const v = (await view.customerAccountView(userId))!
    assert.deepEqual([v.owed, v.overdue, v.credit], [8000, 5000, 0])
    const by = (id: string) => v.invoices.find(i => i.id === id)!
    assert.deepEqual([by(late.id).status, by(late.id).due], ['overdue', 5000])
    assert.equal(by(late.id).link, `/bill/${late.id}/${access.invoiceViewToken(late.id)}`)
    assert.deepEqual([by(current.id).status, by(current.id).link], ['open', null], 'a link staff turned off is not shown')
    assert.deepEqual([by(paid.id).status, by(paid.id).due], ['paid', 0])
    assert.deepEqual([by(voided.id).status, by(voided.id).due], ['cancelled', 0])
    assert.deepEqual(v.quotes.map(q => q.number), [open.number])
    assert.equal(v.quotes[0].link, `/quote/${open.id}/${access.quoteViewToken(open.id)}`)
  })

  it('only their own: another customer\'s invoices never show', async () => {
    const a = await newCustomer(), b = await newCustomer()
    await invoice(a, 1234, new Date())
    const vb = await view.customerAccountView(b)
    assert.equal(vb, null)
  })
})
