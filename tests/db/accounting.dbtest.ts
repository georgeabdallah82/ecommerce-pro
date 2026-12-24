import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The books (lib/accounting-sync.ts, lib/accounting-server.ts, docs/erp-accounting-2026-12.md), on a real PostgreSQL:
// posting from orders, bills and payments; repeating posts nothing; edits post the change; two runs at once; the
// database's own rules (balanced, unchangeable, closed months); manual entries; month close and reopen.
// Close-month checks use March 2001, a month nothing else in the tests is dated in.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/accounting.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `BOOK${Date.now().toString(36)}`
const OLD = '2001-03'
let db: any, sync: typeof import('@/lib/accounting-sync'), books: typeof import('@/lib/accounting-server'), pay: typeof import('@/lib/payables-server')
let actor = { id: '' }, productId = '', n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return String(e?.message || e) } }
const posted = async (key: string) => {
  const rows = await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" = $1 GROUP BY 1 HAVING sum(l.debit - l.credit) <> 0`, key)
  return Object.fromEntries(rows.map((r: any) => [r.k, r.net]))
}
const trialBalance = async () => (await db.$queryRawUnsafe(`SELECT coalesce(sum(debit),0)::bigint d, coalesce(sum(credit),0)::bigint c FROM "JournalLine"`))[0]
async function makeOrder(o: Record<string, unknown>) {
  n++
  return db.order.create({ data: {
    orderNumber: `${stamp}${n}`, email: `${stamp.toLowerCase()}@example.com`, subtotal: 1200, discountTotal: 100, shippingTotal: 300, taxTotal: 0, grandTotal: 1400, currency: 'USD',
    status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: 'COD', shippingAddressJson: '{}',
    items: { create: [{ productId, name: 'Book test', sku: stamp, quantity: 2, unitPrice: 600, totalPrice: 1200, unitCost: 400 }] }, ...o,
  } })
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  sync = await import('@/lib/accounting-sync'); books = await import('@/lib/accounting-server'); pay = await import('@/lib/payables-server')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Books test', role: 'SUPER_ADMIN', passwordHash: 'x' } })).id }
  productId = (await db.product.create({ data: { name: `${stamp} item`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 600, status: 'ACTIVE' } })).id
})
after(async () => { await db.accountingPeriodClose.deleteMany({ where: { month: OLD } }) })

describe('posting from the shop\'s records', () => {
  it('a delivered cash-on-delivery order: sale and cost of goods; a second run posts nothing; the books balance', async () => {
    const o = await makeOrder({})
    await db.orderEvent.create({ data: { orderId: o.id, status: 'DELIVERED', createdAt: new Date('2026-12-03T09:00:00Z') } })
    await sync.syncBooks({ full: true })
    assert.deepEqual(await posted(`order:${o.id}:sale`), { cash: 1400, discounts: 100, sales: -1200, delivery: -300 })
    assert.deepEqual(await posted(`order:${o.id}:cogs`), { cogs: 800, stock: -800 })
    const e = await db.journalEntry.findFirst({ where: { documentKey: `order:${o.id}:sale` } })
    assert.equal(e.date.toISOString().slice(0, 10), '2026-12-03')
    // Other test files run at the same time and add their own records, so count this order's entries, not the run's.
    const mine = () => db.journalEntry.count({ where: { documentKey: { startsWith: `order:${o.id}:` } } })
    const before = await mine()
    await sync.syncBooks({ full: true })
    assert.equal(await mine(), before, 'a second run posts nothing more for this order')
    const tb = await trialBalance()
    assert.equal(tb.d, tb.c)
  })

  it('an order edited after posting gets one entry for the change', async () => {
    const o = await makeOrder({})
    await sync.syncBooks({ full: true })
    await db.order.update({ where: { id: o.id }, data: { subtotal: 1500, grandTotal: 1700 } })
    await sync.syncBooks()
    assert.deepEqual(await posted(`order:${o.id}:sale`), { cash: 1700, discounts: 100, sales: -1500, delivery: -300 })
    const entries = await db.journalEntry.findMany({ where: { documentKey: `order:${o.id}:sale` }, orderBy: { createdAt: 'asc' } })
    assert.equal(entries.length, 2)
    assert.match(entries[1].memo, /\(change\)/)
  })

  it('supplier bills and payments post; a voided payment is reversed', async () => {
    const name = `${stamp} Supplies`
    const bill = await pay.createBill(actor, { supplierName: name, lines: [{ description: 'Boxes', quantity: 1, unitCost: 900 }] })
    const p = await pay.recordPayment(actor, { supplierName: name, amount: 900, method: 'BANK_TRANSFER' })
    await sync.syncBooks()
    assert.deepEqual(await posted(`bill:${bill.id}`), { supplier_costs: 900, payable: -900 })
    assert.deepEqual(await posted(`spay:${p.id}`), { payable: 900, bank: -900 })
    await pay.voidPayment(actor, p.id, 'Bounced')
    await sync.syncBooks()
    assert.deepEqual(await posted(`spay:${p.id}`), {})
    assert.equal(await db.journalEntry.count({ where: { documentKey: `spay:${p.id}` } }), 2, 'the payment and its reversal both stay')
  })

  it('two runs at the same moment post each difference once', async () => {
    const orders = await Promise.all([1, 2, 3].map(() => makeOrder({ channel: 'pos', paymentMethod: 'CASH', tendersJson: JSON.stringify({ tenders: [{ method: 'CASH', amount: 1400 }] }) })))
    await Promise.all([sync.syncBooks(), sync.syncBooks(), sync.syncBooks({ full: true })])
    for (const o of orders) assert.equal(await db.journalEntry.count({ where: { documentKey: `order:${o.id}:sale` } }), 1)
    const tb = await trialBalance()
    assert.equal(tb.d, tb.c)
  })
})

describe('the database\'s own rules', () => {
  it('an unbalanced entry is refused when its transaction commits; entries cannot be changed or deleted', async () => {
    const [cash, sales] = await Promise.all(['cash', 'sales'].map(k => db.ledgerAccount.findUnique({ where: { systemKey: k } })))
    // Through a plain client: the check runs at COMMIT, which Prisma's adapter reports as a closed transaction.
    const driver = 'pg' // a plain PostgreSQL client (no type declarations in this project: loaded by name)
    const pg = (await import(driver)).default
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    try {
      await client.query('BEGIN')
      await client.query(`INSERT INTO "JournalEntry" (id, number, date, memo, source, "documentKey", currency) VALUES ($1, $1, '2026-12-01', 'x', 'manual', $1, 'USD')`, [`${stamp}-BAD`])
      await client.query(`INSERT INTO "JournalLine" (id, "entryId", "accountId", debit, credit) VALUES ($1 || 'a', $1, $2, 100, 0), ($1 || 'b', $1, $3, 0, 90)`, [`${stamp}-BAD`, cash.id, sales.id])
      const bad = await refusal(client.query('COMMIT'))
      assert.match(bad || '', /must balance/)
    } finally { await client.end() }
    assert.equal(await db.journalEntry.count({ where: { number: `${stamp}-BAD` } }), 0)
    const one = await refusal(db.journalEntry.create({ data: { number: `${stamp}-ONE`, date: new Date('2026-12-01'), memo: 'x', source: 'manual', documentKey: `test:${stamp}`, currency: 'USD', lines: { create: [{ accountId: cash.id, debit: 100, credit: 100 }] } } }))
    assert.match(one || '', /JournalLine_one_side|check constraint/)
    const e = await db.journalEntry.findFirst({ select: { id: true } })
    assert.match(await refusal(db.$executeRawUnsafe(`UPDATE "JournalEntry" SET memo = 'x' WHERE id = '${e.id}'`)) || '', /never changed or deleted/)
    assert.match(await refusal(db.$executeRawUnsafe(`DELETE FROM "JournalLine" WHERE "entryId" = '${e.id}'`)) || '', /never changed or deleted/)
  })
})

describe('manual entries', () => {
  it('posts a balanced entry, refuses one that is not, reverses once, and only manual ones', async () => {
    const [cash, equity] = await Promise.all(['cash', 'equity'].map(k => db.ledgerAccount.findUnique({ where: { systemKey: k } })))
    const e = await books.createManualEntry(actor, { date: '2026-12-01', memo: 'Owner puts money in', lines: [{ accountId: cash.id, debit: 50000 }, { accountId: equity.id, credit: 50000 }] })
    assert.match(e.number, /^JE-\d{6}$/)
    assert.match(await refusal(books.createManualEntry(actor, { date: '2026-12-01', memo: 'Off', lines: [{ accountId: cash.id, debit: 100 }, { accountId: equity.id, credit: 99 }] })) || '', /must be equal/)
    assert.match(await refusal(books.createManualEntry(actor, { date: '2999-01-01', memo: 'Future', lines: [{ accountId: cash.id, debit: 1 }, { accountId: equity.id, credit: 1 }] })) || '', /future/)
    const r = await books.reverseManualEntry(actor, e.id)
    assert.match(r.memo, new RegExp(`Reverses ${e.number}`))
    assert.match(await refusal(books.reverseManualEntry(actor, e.id)) || '', /already reversed/)
    const auto = await db.journalEntry.findFirst({ where: { source: 'sale' }, select: { id: true } })
    assert.match(await refusal(books.reverseManualEntry(actor, auto.id)) || '', /Only manual entries/)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'accounting.manual_entry', entityId: e.id } }))
  })
})

describe('closing a month', () => {
  it('locks it: no entries, bills or payments dated in it; a late refund lands today; reopening opens it again', async () => {
    const o = await makeOrder({ channel: 'pos', paymentMethod: 'CASH', createdAt: new Date(`${OLD}-10T10:00:00Z`), tendersJson: JSON.stringify({ tenders: [{ method: 'CASH', amount: 1400 }] }) })
    await books.closeMonth(actor, OLD)
    const sale = await db.journalEntry.findFirst({ where: { documentKey: `order:${o.id}:sale` } })
    assert.equal(sale.date.toISOString().slice(0, 7), OLD, 'closing first brings the month up to date')
    const [cash, equity] = await Promise.all(['cash', 'equity'].map(k => db.ledgerAccount.findUnique({ where: { systemKey: k } })))
    assert.match(await refusal(books.createManualEntry(actor, { date: `${OLD}-15`, memo: 'Too late', lines: [{ accountId: cash.id, debit: 1 }, { accountId: equity.id, credit: 1 }] })) || '', /are closed/)
    assert.match(await refusal(db.journalEntry.create({ data: { number: `${stamp}-OLD`, date: new Date(`${OLD}-15`), memo: 'x', source: 'manual', documentKey: `test:${stamp}:old`, currency: 'USD', lines: { create: [{ accountId: cash.id, debit: 1 }, { accountId: equity.id, credit: 1 }] } } })) || '', /are closed/)
    assert.match(await refusal(pay.createBill(actor, { supplierName: `${stamp} Old`, issuedOn: `${OLD}-15`, lines: [{ description: 'x', quantity: 1, unitCost: 100 }] })) || '', /are closed/)
    // A refund recorded in the closed month is posted today, saying so.
    await db.paymentTransaction.create({ data: { orderId: o.id, provider: 'pos', status: 'refunded', amount: 400, currency: 'USD', createdAt: new Date(`${OLD}-20T10:00:00Z`) } })
    await db.order.update({ where: { id: o.id }, data: { paymentStatus: 'PARTIALLY_REFUNDED' } })
    await sync.syncBooks()
    const late = await db.journalEntry.findFirst({ where: { documentKey: { startsWith: `order:${o.id}:refund:` } } })
    assert.equal(late.date.toISOString().slice(0, 10), new Date().toISOString().slice(0, 10))
    assert.match(late.memo, /late: from 2001-03-20, a closed month/)
    assert.match(await refusal(books.closeMonth(actor, new Date().toISOString().slice(0, 7))) || '', /has ended/)
    await books.reopenMonth(actor, OLD)
    const ok = await books.createManualEntry(actor, { date: `${OLD}-15`, memo: 'Now open', lines: [{ accountId: cash.id, debit: 1 }, { accountId: equity.id, credit: 1 }] })
    assert.ok(ok.id)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'accounting.month_reopened', entityId: OLD } }))
  })
})

describe('reports', () => {
  it('the balance sheet balances and the profit and loss adds up from the posted entries', async () => {
    const { balanceSheet, profitAndLoss } = await import('@/lib/accounting')
    const today = new Date().toISOString().slice(0, 10)
    const sheet = balanceSheet(await books.balances(null, today))
    assert.equal(sheet.balanced, true, JSON.stringify({ a: sheet.totalAssets, l: sheet.totalLiabilities, e: sheet.totalEquity }))
    const pl = profitAndLoss(await books.balances(null, today))
    assert.equal(pl.netProfit, sheet.profitToDate)
  })
})
