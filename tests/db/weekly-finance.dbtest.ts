import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The weekly report's "Money and stock" section (lib/weekly-finance-server.ts, docs/weekly-finance-alerts-2026-12.md)
// on a real PostgreSQL: an overdue customer invoice, expired stock, an account over budget and an unmatched bank line
// all show, and the Monday email carries them (the email service is stubbed: nothing is sent).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/weekly-finance.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `WF${Date.now().toString(36)}`
let db: any, wf: typeof import('@/lib/weekly-finance-server')
let actor = { id: '' }, bankLineId = ''
const now = new Date()
const year = now.getUTCFullYear()

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  wf = await import('@/lib/weekly-finance-server')
  const ar = await import('@/lib/receivables-server'), sc = await import('@/lib/stock-control-server'), books = await import('@/lib/accounting-server'), bank = await import('@/lib/bank-server'), sync = await import('@/lib/accounting-sync')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Weekly test', role: 'SUPER_ADMIN', passwordHash: 'x' } })).id }
  // A customer 40 days late on an invoice.
  const customer = (await db.user.create({ data: { email: `${stamp.toLowerCase()}c@example.com`, name: `${stamp} customer`, role: 'CUSTOMER', passwordHash: 'x' } })).id
  const old = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10), due = new Date(now.getTime() - 40 * 86_400_000).toISOString().slice(0, 10)
  await ar.createInvoice(actor, { userId: customer, issuedOn: old, dueOn: due, lines: [{ description: 'Wholesale', quantity: 1, unitPrice: 77700 }] })
  // A lot that expired last month, still on the shelf.
  const product = await db.product.create({ data: { name: `${stamp} milk`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 500, costPrice: 300, status: 'ACTIVE' } })
  const inv = await db.inventoryItem.create({ data: { productId: product.id, quantity: 6 } })
  await sc.recordBatch(actor, { inventoryId: inv.id, lot: `${stamp}-L1`, expiresOn: new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10), receivedQty: 6, receivedOn: old })
  // An expense this year far above a tiny budget for it.
  const petty = await db.ledgerAccount.findUnique({ where: { systemKey: 'petty_cash' } }), cash = await db.ledgerAccount.findUnique({ where: { systemKey: 'cash' } })
  await books.createManualEntry(actor, { date: now.toISOString().slice(0, 10), memo: `${stamp} petty`, lines: [{ accountId: petty.id, debit: 99900 }, { accountId: cash.id, credit: 99900 }] })
  await db.budgetLine.deleteMany({ where: { year, accountId: petty.id } })
  await db.budgetLine.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1, accountId: petty.id, amount: 1 })) })
  // A bank line not matched (dated today: after any day another test reconciles up to).
  bankLineId = (await bank.addLine(actor, { date: now.toISOString().slice(0, 10), description: `${stamp} unknown transfer`, amount: -4321 })).id
  await sync.syncBooks({ actorId: actor.id })
})

after(async () => {
  await db.bankStatementLine.deleteMany({ where: { id: bankLineId } }).catch(() => undefined)
  const petty = await db.ledgerAccount.findUnique({ where: { systemKey: 'petty_cash' } })
  await db.budgetLine.deleteMany({ where: { year, accountId: petty.id, amount: 1 } })
})

describe('money and stock in the weekly report', () => {
  it('shows the overdue customer, the expired lot, the account over budget and the bank line, in red', async () => {
    const f = (await wf.weekFinance(now))!
    const by = Object.fromEntries(f.lines.map(l => [l.label.replace(/ \(.*\)$/, ''), l]))
    assert.equal(f.allClear, false)
    assert.ok(by['Customers late paying'].bad && /from \d+ customers?/.test(by['Customers late paying'].value))
    assert.ok(by['Expired stock on the shelf'].bad && /units?, USD/.test(by['Expired stock on the shelf'].value))
    assert.ok(by['Over budget'].bad && /Petty cash spending \+USD/.test(by['Over budget'].value))
    assert.ok(by['Bank lines to match'].bad)
  })

  it('the Monday email carries the section, in the HTML and the plain text', async () => {
    const { sendWeeklyReportEmail } = await import('@/lib/email')
    const { weeklyFacts } = await import('@/lib/weekly-report')
    const sent: any[] = []
    const realFetch = globalThis.fetch
    process.env.RESEND_API_KEY = 're_test_not_a_real_key'; process.env.EMAIL_FROM = 'Shop <shop@example.com>'
    globalThis.fetch = (async (_url: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: 'stub' }), { status: 200, headers: { 'content-type': 'application/json' } }) }) as typeof fetch
    try {
      const finance = await wf.weekFinance(now)
      const today = now.toISOString().slice(0, 10)
      await sendWeeklyReportEmail('owner@example.com', { subject: 'Your week', weekLabel: 'This week', currency: 'USD', facts: weeklyFacts([], today, new Set(), 'Lebanon'), ordersChange: '', salesChange: '', cashWithDrivers: 0, lowStock: 0, adSpend: 0, health: null, finance })
    } finally {
      globalThis.fetch = realFetch; delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM
    }
    const mail = sent.find(m => m.subject === 'Your week')
    assert.ok(mail, 'the email was handed to the email service')
    assert.match(mail.html, /Money and stock<\/p>/)
    assert.match(mail.html, /Some of this needs you/)
    assert.match(mail.html, /Customers late paying/)
    assert.match(mail.text, /Money and stock: some of this needs you\./)
    assert.match(mail.text, /- Expired stock on the shelf: /)
  })
})
