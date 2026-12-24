import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { allocateBatches, daysLeft, difference, expiryBucket, takeTotals } from '@/lib/stock-control'
import { isBalanced, stockAdjustmentDocuments, stockAdjustmentPosting } from '@/lib/accounting'

// Stock takes, batches and expiry, the arithmetic and the wiring (docs/erp-stock-control-2026-12.md).
const batch = (id: string, receivedQty: number, expiresOn: string | null, receivedOn = '2026-01-01', closedAt: string | null = null) => ({ id, lot: id, receivedQty, expiresOn, receivedOn, closedAt })
const NOW = new Date('2026-12-24T12:00:00Z')

describe('what is left of each batch', () => {
  it('the earliest-expiring is taken as sold first: what remains is in the latest-expiring batches', () => {
    const { remaining, withoutBatch } = allocateBatches(15, [batch('jan', 10, '2027-01-31'), batch('mar', 10, '2027-03-31'), batch('feb', 10, '2027-02-28')])
    assert.deepEqual([remaining.get('mar'), remaining.get('feb'), remaining.get('jan')], [10, 5, 0])
    assert.equal(withoutBatch, 0)
  })
  it('stock beyond every batch was received without one; a batch with no date counts as the latest; closed batches hold nothing', () => {
    const r = allocateBatches(30, [batch('nodate', 5, null), batch('a', 10, '2027-01-01'), batch('closed', 50, '2028-01-01', '2026-01-01', '2026-06-01')])
    assert.deepEqual([r.remaining.get('nodate'), r.remaining.get('a'), r.remaining.has('closed'), r.withoutBatch], [5, 10, false, 15])
  })
  it('nothing on hand, or less than zero, leaves every batch empty', () => {
    assert.equal(allocateBatches(-3, [batch('a', 4, '2027-01-01')]).remaining.get('a'), 0)
  })
})

describe('expiry', () => {
  it('days left and buckets: still good on its expiry day', () => {
    assert.equal(daysLeft('2026-12-24', NOW), 0)
    assert.equal(expiryBucket('2026-12-24', NOW), 'd30')
    assert.equal(expiryBucket('2026-12-23', NOW), 'expired')
    assert.equal(expiryBucket('2027-02-20', NOW), 'd60')
    assert.equal(expiryBucket('2027-03-20', NOW), 'd90')
    assert.equal(expiryBucket('2027-06-01', NOW), 'later')
    assert.equal(expiryBucket(null, NOW), 'none')
  })
})

describe('stock takes', () => {
  it('a difference is counted minus what the system showed when it was counted, valued at average cost', () => {
    assert.equal(difference({ expected: 10, counted: 7 }), -3)
    const t = takeTotals([{ expected: 10, counted: 7, unitCost: 250 }, { expected: 4, counted: 6, unitCost: 100 }, { expected: 3, counted: 3, unitCost: 900 }, { expected: 1, counted: 0, unitCost: null }])
    assert.deepEqual(t, { lines: 4, changed: 3, unitsUp: 2, unitsDown: 4, gain: 200, loss: 750, net: -550, noCost: 1 })
  })
})

describe('the books', () => {
  it('missing stock: Stock adjustments debited, Stock credited; found stock the other way', () => {
    const loss = stockAdjustmentPosting({ documentKey: 'invmove:m', date: '2026-12-24T10:00:00Z', memo: 'x', value: -750 })
    assert.deepEqual(loss.lines, [{ account: 'stock_adjustments', debit: 750 }, { account: 'stock', credit: 750 }])
    assert.ok(isBalanced(loss.lines))
    assert.deepEqual(stockAdjustmentPosting({ documentKey: 'k', date: '2026-12-24', memo: 'x', value: 200 }).lines, [{ account: 'stock', debit: 200 }, { account: 'stock_adjustments', credit: 200 }])
  })
  it('a stock take posts as one document with the net value; any other costed adjustment on its own; uncosted ones not at all', () => {
    const docs = stockAdjustmentDocuments([
      { id: 'a', quantity: -3, unitCost: 250, referenceId: 'stocktake:T1', reason: 'Stock take ST-00001', createdAt: '2026-12-24T10:00:00Z' },
      { id: 'b', quantity: 2, unitCost: 100, referenceId: 'stocktake:T1', reason: 'Stock take ST-00001', createdAt: '2026-12-24T10:00:01Z' },
      { id: 'c', quantity: -1, unitCost: 400, referenceId: null, reason: 'Broken jar', createdAt: '2026-12-24T11:00:00Z' },
      { id: 'd', quantity: -5, unitCost: null, referenceId: null, reason: 'Old import', createdAt: '2026-12-24T11:00:00Z' },
    ])
    assert.deepEqual(docs.map(d => [d.documentKey, d.lines.find(l => l.account === 'stock')?.credit ?? -(d.lines.find(l => l.account === 'stock')?.debit ?? 0)]), [['stocktake:T1', 550], ['invmove:c', 400]])
  })
})

describe('wiring and rules', () => {
  const route = readFileSync('app/api/admin/stock-control/route.ts', 'utf8')
  it('reading needs inventory.view; changing needs inventory.manage; posting a stock take asks for the password again', () => {
    assert.match(route, /export async function GET[\s\S]*?requirePermission\('inventory\.view'\)/)
    assert.match(route, /export async function POST[\s\S]*?requirePermission\('inventory\.manage'\)/)
    assert.match(route, /case 'post': \{[\s\S]{0,200}await assertRecentSignIn\(actor\)/)
  })
  it('manual adjustments (and the quick count) carry the average cost, so the books follow them', () => {
    assert.match(readFileSync('app/api/admin/inventory/route.ts', 'utf8'), /inventoryMovement\.create\(\{ data: \{[^}]*unitCost: product\?\.costPrice \?\? 0/)
    assert.match(readFileSync('lib/accounting-sync.ts', 'utf8'), /stockAdjustmentDocuments\(stockMoves\)/)
  })
  const sql = readFileSync('prisma/migrations/20261224200000_erp_stock_control/migration.sql', 'utf8')
  it('the migration is additive and guards stock takes and batches', () => {
    assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN)\b/i)
    assert.doesNotMatch(sql, /\bALTER\s+COLUMN\b/i)
    assert.doesNotMatch(sql, /^\s*(DELETE\s+FROM|UPDATE\s+")/im)
    assert.match(sql, /ALTER TABLE "InventoryMovement" ADD COLUMN\s+"unitCost" INTEGER;/)
    for (const t of ['StockTake_rules', 'StockTakeLine_rules', 'StockBatch_rules']) assert.match(sql, new RegExp(`CREATE TRIGGER "${t}"`), t)
    // Only foreign keys the Prisma schema declares (CI checks that the migrations match the schema).
    assert.equal((sql.match(/FOREIGN KEY/g) || []).length, 1)
  })
})

describe('the last stock changes that bypassed the books', () => {
  it('the till warns (does not block) when an expired lot is on the shelf; the product list carries it, the offline catalog too', () => {
    const route = readFileSync('app/api/pos/products/route.ts', 'utf8')
    assert.match(route, /expiredOnShelf\(rows\.map\(r => r\.id\), shop\)/)
    assert.equal((route.match(/withExpiry\(/g) || []).length, 4) // catalog, no search, exact code, search
    const till = readFileSync('components/pos-till.tsx', 'utf8')
    assert.match(till, /const old = product\.expired\?\.\[variant\?\.id \?\? ''\]/)
    assert.match(till, /Check the date: /)
  })
  it('spreadsheet imports carry the average cost; deleted products and removed options post their stock at once', () => {
    assert.equal((readFileSync('app/api/admin/imports/route.ts', 'utf8').match(/unitCost: await costOf\(tx, productId\)/g) || []).length, 2)
    assert.match(readFileSync('lib/product-delete.ts', 'utf8'), /postInTransaction\(tx, stockAdjustmentPosting\(\{ documentKey: `productdel:\$\{id\}`/)
    assert.match(readFileSync('app/api/admin/products/[id]/route.ts', 'utf8'), /postInTransaction\(tx as any,stockAdjustmentPosting\(\{documentKey:`variantdel:\$\{inv\.id\}`/)
  })
})
