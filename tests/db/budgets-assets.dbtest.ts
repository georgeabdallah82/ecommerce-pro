import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Budgets and fixed assets (lib/budgets-server.ts, lib/fixed-assets-server.ts, docs/erp-budgets-assets-2026-12.md), on
// a real PostgreSQL: saving and reading a budget, an asset's whole life in the books (bought, depreciated, a correction,
// sold, voided), and the database's own rules.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/budgets-assets.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `BA${Date.now().toString(36)}`
let db: any, budgets: typeof import('@/lib/budgets-server'), fa: typeof import('@/lib/fixed-assets-server'), sync: typeof import('@/lib/accounting-sync')
let actor = { id: '' }
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
// Net per account over every document of an asset.
const books = async (assetId: string) => Object.fromEntries((await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" LIKE $1 GROUP BY 1`, `asset:${assetId}:%`)).filter((r: any) => r.net !== 0).map((r: any) => [r.k, r.net]))
// Months whose depreciation still stands (net on the Depreciation account; a reversed month nets to nothing).
const depMonths = async (assetId: string) => Number((await db.$queryRawUnsafe(`SELECT count(*) FROM (SELECT e."documentKey" FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" LIKE $1 AND a."systemKey" = 'depreciation' GROUP BY 1 HAVING sum(l.debit - l.credit) <> 0) x`, `asset:${assetId}:dep:%`))[0].count)

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  budgets = await import('@/lib/budgets-server'); fa = await import('@/lib/fixed-assets-server'); sync = await import('@/lib/accounting-sync')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Budget test', role: 'SUPER_ADMIN', passwordHash: 'x' } })).id }
})

describe('budgets', () => {
  it('a year is saved per account and month, read back with the books beside it, and replaced when saved again', async () => {
    const year = 2090 + (Date.now() % 9)
    const running = await db.ledgerAccount.findUnique({ where: { systemKey: 'running_costs' } })
    await budgets.saveBudget(actor, { year, rows: [{ accountId: running.id, amounts: [100, 0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 1200] }] })
    let b = await budgets.loadBudget(year)
    const row = b.rows.find(r => r.accountId === running.id)!
    assert.deepEqual(row.budget, [100, 0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 1200])
    assert.equal(row.actual.length, 12)
    assert.equal(b.monthsDone, 0)
    await budgets.saveBudget(actor, { year, rows: [{ accountId: running.id, amounts: Array(12).fill(50) }] })
    b = await budgets.loadBudget(year)
    assert.equal(b.rows.find(r => r.accountId === running.id)!.budget.reduce((n, x) => n + x, 0), 600)
    assert.equal(await db.budgetLine.count({ where: { year, accountId: running.id } }), 12)
    const cash = await db.ledgerAccount.findUnique({ where: { systemKey: 'cash' } })
    assert.match((await refusal(budgets.saveBudget(actor, { year, rows: [{ accountId: cash.id, amounts: Array(12).fill(1) }] })))!.message, /income and expense accounts/)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'budget.saved', entityId: String(year) } }))
  })
})

describe('fixed assets', () => {
  let id = ''
  it('added with the next number; the books get the purchase and every ended month of depreciation', async () => {
    const a = await fa.createAsset(actor, { name: `${stamp} chiller`, purchasedOn: '2025-01-10', cost: 240000, salvageValue: 0, usefulLifeMonths: 24, paidFrom: 'bank' })
    id = a.id
    assert.match(a.number, /^FA-\d{5}$/)
    await sync.syncBooks({ actorId: actor.id })
    const now = new Date(), ended = (now.getUTCFullYear() - 2025) * 12 + now.getUTCMonth() - 1 // months Feb 2025 .. last month
    const months = Math.min(24, ended)
    assert.equal(await depMonths(id), months)
    assert.deepEqual(await books(id), { fixed_assets: 240000, bank: -240000, depreciation: 10000 * months, accumulated_depreciation: -10000 * months })
  })

  it('a correction (a shorter life) posts the difference, and months it no longer has are reversed', async () => {
    await fa.updateAsset(actor, id, { name: `${stamp} chiller`, purchasedOn: '2025-01-10', cost: 240000, salvageValue: 0, usefulLifeMonths: 12, paidFrom: 'bank' })
    await sync.syncBooks({ actorId: actor.id })
    assert.equal(await depMonths(id), 12)
    assert.deepEqual(await books(id), { fixed_assets: 240000, bank: -240000, depreciation: 240000, accumulated_depreciation: -240000 })
    assert.ok(await db.auditLog.findFirst({ where: { entityId: id, action: 'fixed_asset.updated' } }))
  })

  it('sold: the gain is booked; its money can no longer change; it is never deleted', async () => {
    await fa.disposeAsset(actor, id, { disposedOn: '2026-03-05', proceeds: 5000, to: 'cash' })
    await sync.syncBooks({ actorId: actor.id })
    assert.deepEqual(await books(id), { bank: -240000, cash: 5000, depreciation: 240000, asset_disposal: -5000 })
    assert.match((await refusal(fa.updateAsset(actor, id, { name: `${stamp} chiller`, purchasedOn: '2025-01-10', cost: 1000, usefulLifeMonths: 12, paidFrom: 'bank' })))!.message, /sold or scrapped asset's money cannot change/)
    assert.equal((await refusal(fa.disposeAsset(actor, id, { disposedOn: '2026-03-06', proceeds: 0 })))?.status, 409)
    assert.match((await refusal(db.fixedAsset.delete({ where: { id } })))!.message, /never deleted/)
  })

  it('voided: everything it posted is reversed, and it never changes again', async () => {
    await fa.voidAsset(actor, id, 'Entered by mistake')
    await sync.syncBooks({ actorId: actor.id })
    assert.deepEqual(await books(id), {})
    assert.match((await refusal(db.fixedAsset.update({ where: { id }, data: { notes: 'x' } })))!.message, /voided and cannot change/)
  })

  it('refuses a future purchase, an end value above the cost, and an unknown source of money', async () => {
    const base = { name: `${stamp} x`, purchasedOn: '2026-01-01', cost: 1000, usefulLifeMonths: 12, paidFrom: 'bank' }
    assert.match((await refusal(fa.createAsset(actor, { ...base, purchasedOn: '2099-01-01' })))!.message, /future/)
    assert.match((await refusal(fa.createAsset(actor, { ...base, salvageValue: 1000 })))!.message, /less than what it cost/)
    assert.match((await refusal(fa.createAsset(actor, { ...base, paidFrom: 'sales' })))!.message, /where the money came from/)
  })
})
