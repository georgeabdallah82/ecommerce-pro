import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Monthly statements on a real PostgreSQL (docs/monthly-statements-2026-12.md). Emails go to a stand-in for the email
// service, so nothing leaves the machine. Each run is limited to this file's customers; the setting is put back after.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `MS${Date.now()}`
const SITE = 'https://shop.example.com'
let db: any, ar: typeof import('@/lib/receivables-server'), ms: typeof import('@/lib/monthly-statements')
let actor: { id: string }
let savedSetting: any = null
const realFetch = globalThis.fetch
const outbox: Array<{ to: string; subject: string; text: string }> = []
let failEmails = false
let n = 0
const today = () => new Date().toISOString().slice(0, 10)
const newCustomer = async (email = `${stamp.toLowerCase()}${++n}@example.com`) => (await db.user.create({ data: { email, name: `Account ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const invoiceFor = async (userId: string, cents: number) => (await ar.createInvoice(actor, { userId, issuedOn: today(), lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] })).invoice
const settings = (s: Record<string, unknown>) => ms.saveStatementSettings(actor, { on: true, day: 1, ...s })
const sentTo = (email: string) => outbox.filter(m => m.to === email || (Array.isArray(m.to) && (m.to as string[]).includes(email)))

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); ms = await import('@/lib/monthly-statements')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Statements test', role: 'ADMIN', passwordHash: 'x' } })).id }
  savedSetting = await db.setting.findUnique({ where: { key: ms.STATEMENT_SETTINGS_KEY } })
  process.env.RESEND_API_KEY = 're_test_not_a_real_key'; process.env.EMAIL_FROM = 'Shop <shop@example.com>'
  globalThis.fetch = (async (input: any, init?: any) => {
    const href = String(input?.url ?? input)
    if (href.includes('resend.com')) {
      if (failEmails) return new Response(JSON.stringify({ message: 'down' }), { status: 500, headers: { 'content-type': 'application/json' } })
      const b = JSON.parse(String(init.body)); outbox.push({ to: b.to, subject: b.subject, text: b.text })
      return new Response(JSON.stringify({ id: `em_${outbox.length}` }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return realFetch(input, init)
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = realFetch; delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM
  if (savedSetting) await db.setting.update({ where: { key: savedSetting.key }, data: { value: savedSetting.value } })
  else await db.setting.deleteMany({ where: { key: ms.STATEMENT_SETTINGS_KEY } })
})

describe('monthly statements', () => {
  it('off: nothing is sent', async () => {
    const userId = await newCustomer()
    await invoiceFor(userId, 5000)
    await settings({ on: false })
    const r = await ms.runMonthlyStatements(new Date(), SITE, [userId])
    assert.equal(r.sent, 0)
    assert.match(r.note, /off/)
  })

  it('on: each customer who owes gets one statement a month, with their invoices and pay links', async () => {
    const email = `${stamp.toLowerCase()}-owes@example.com`
    const userId = await newCustomer(email)
    const inv = await invoiceFor(userId, 12_500)
    await settings({})
    const r = await ms.runMonthlyStatements(new Date(), SITE, [userId])
    assert.equal(r.sent, 1)
    const [mail] = sentTo(email)
    assert.match(mail.subject, /^Your statement from .+, [A-Z][a-z]+ \d{4}$/)
    assert.ok(mail.text.includes(`Invoice ${inv.number}`), 'the invoice')
    assert.ok(mail.text.includes('USD 125.00'), 'what is owed')
    assert.ok(mail.text.includes(`${SITE}/bill/${inv.id}/`), 'its private link')
    assert.ok(await db.auditLog.findFirst({ where: { action: 'receivables.statement_sent', entityId: userId } }))
    // The same month: not again.
    assert.equal((await ms.runMonthlyStatements(new Date(), SITE, [userId])).sent, 0)
    assert.equal(sentTo(email).length, 1)
  })

  it('not before the chosen day of the month', async () => {
    const d = new Date().getUTCDate()
    if (d >= 28) return // the 28th to the 31st: no later day to choose; covered on the other days
    const userId = await newCustomer()
    await invoiceFor(userId, 3000)
    await settings({ day: d + 1 })
    const r = await ms.runMonthlyStatements(new Date(), SITE, [userId])
    assert.equal(r.sent, 0)
    assert.match(r.note, /from the \d+(st|nd|rd|th)/)
  })

  it('leaves out statements off, no real email, nothing owed', async () => {
    await settings({})
    const off = await newCustomer(), phoneOnly = await newCustomer(`${stamp.toLowerCase()}-${++n}@phone.invalid`), paid = await newCustomer()
    await invoiceFor(off, 1000); await invoiceFor(phoneOnly, 1000)
    await ms.setCustomerStatementsOff(actor, off, true)
    await invoiceFor(paid, 1000)
    await ar.recordCustomerPayment(actor, { userId: paid, amount: 1000, method: 'BANK_TRANSFER', clientRef: `${stamp}-${++n}-pay` })
    const r = await ms.runMonthlyStatements(new Date(), SITE, [off, phoneOnly, paid])
    assert.equal(r.sent, 0)
    assert.equal((await ms.statementStatusFor(off)).off, true)
    await ms.setCustomerStatementsOff(actor, off, false)
    assert.equal((await ms.runMonthlyStatements(new Date(), SITE, [off])).sent, 1, 'back on: sent')
  })

  it('an email that fails gives the month back, and the next run sends it', async () => {
    await settings({})
    const email = `${stamp.toLowerCase()}-retry@example.com`
    const userId = await newCustomer(email)
    await invoiceFor(userId, 2000)
    failEmails = true
    try { assert.equal((await ms.runMonthlyStatements(new Date(), SITE, [userId])).failed, 1) } finally { failEmails = false }
    assert.equal(await db.auditLog.count({ where: { action: 'receivables.statement_sent', entityId: userId } }), 0)
    assert.equal((await ms.runMonthlyStatements(new Date(), SITE, [userId])).sent, 1)
    assert.equal(sentTo(email).length, 1)
  })

  it('two runs at the same moment send one statement', async () => {
    await settings({})
    const email = `${stamp.toLowerCase()}-race@example.com`
    const userId = await newCustomer(email)
    await invoiceFor(userId, 2000)
    const [a, b] = await Promise.all([ms.runMonthlyStatements(new Date(), SITE, [userId]), ms.runMonthlyStatements(new Date(), SITE, [userId])])
    assert.equal(a.sent + b.sent, 1)
    assert.equal(sentTo(email).length, 1)
  })
})
