import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { band, receivedByProduct, valueStock, weightedAverage, type StockProduct } from '@/lib/stock-value'

// Stock value and true cost, the arithmetic (docs/erp-stock-value-2026-12.md).
describe('weighted average cost', () => {
  it('averages what is on hand and what arrived, by units', () => {
    assert.equal(weightedAverage(1000, 10, 10, 2000), 1500)
    assert.equal(weightedAverage(1000, 30, 10, 2000), 1250)
    assert.equal(weightedAverage(333, 2, 1, 334), 333)
  })
  it('no cost yet, or nothing (or less) on hand: the delivery\'s cost', () => {
    assert.equal(weightedAverage(null, 10, 5, 700), 700)
    assert.equal(weightedAverage(1000, 0, 5, 700), 700)
    assert.equal(weightedAverage(1000, -3, 5, 700), 700)
  })
  it('a delivery with no cost or no units changes nothing', () => {
    assert.equal(weightedAverage(1000, 10, 5, 0), 1000)
    assert.equal(weightedAverage(null, 10, 5, 0), null)
    assert.equal(weightedAverage(1000, 10, 0, 500), 1000)
  })
  it('two lines of one product in a delivery count as one, at their average; lines at cost 0 are left out', () => {
    const r = receivedByProduct([{ productId: 'a', quantity: 2, unitCost: 100 }, { productId: 'a', quantity: 6, unitCost: 300 }, { productId: 'b', quantity: 5, unitCost: 0 }])
    assert.deepEqual(Object.fromEntries(r), { a: { quantity: 8, unitCost: 250 } })
  })
})

describe('stock value', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')
  const p = (id: string, cost: number | null, price: number, created = '2026-01-01'): StockProduct => ({ id, name: id.toUpperCase(), sku: `SKU-${id}`, costPrice: cost, basePrice: price, status: 'ACTIVE', createdAt: created })
  const items = [
    { productId: 'a', locationId: 'L1', quantity: 4 }, { productId: 'a', locationId: 'L2', quantity: 6 },
    { productId: 'b', locationId: 'L1', quantity: 3 },
    { productId: 'c', locationId: 'L1', quantity: -2 },
    { productId: 'd', locationId: 'L2', quantity: 5 },
  ]
  const sales = new Map([
    ['a', { lastSoldAt: '2026-12-20', sold90: 45 }],
    ['b', { lastSoldAt: '2026-08-01', sold90: 0 }],
  ])
  const r = valueStock(items, [p('a', 500, 1000), p('b', null, 2000), p('c', 100, 300), p('d', 200, 400, '2026-12-10')], sales, now)

  it('values stock at cost and at price; no cost leaves the product out of the cost value; below zero counts as 0', () => {
    assert.deepEqual(r.totals, { units: 18, value: 6000, retail: 18000, missingCostProducts: 1, negativeProducts: 1 })
    const loc = Object.fromEntries(r.byLocation)
    assert.deepEqual(loc.L1, { units: 7, value: 2000, retail: 10000, missingCost: 3 })
    assert.deepEqual(loc.L2, { units: 11, value: 4000, retail: 8000, missingCost: 0 })
  })
  it('most valuable first, with days since last sale and days of stock left', () => {
    assert.deepEqual(r.rows.map(x => x.id), ['a', 'd', 'b'])
    const a = r.rows[0]
    assert.deepEqual([a.daysSinceSale, a.coverDays, a.band], [4, 20, 'selling'])
    assert.equal(r.rows.find(x => x.id === 'b')!.band, 'slow90')
    assert.equal(r.rows.find(x => x.id === 'd')!.band, 'new')
  })
  it('bands', () => {
    assert.deepEqual([[0, 400], [29, 400], [30, 400], [90, 400], [180, 400], [null, 10], [null, 40]].map(([d, age]) => band(d as number | null, age as number)), ['selling', 'selling', 'slow30', 'slow90', 'dead180', 'new', 'never'])
  })
})

describe('wiring and protection', () => {
  it('a delivery updates the cost inside the receipt transaction, after the stock and the bill', () => {
    const route = readFileSync('app/api/admin/purchase-orders/[id]/route.ts', 'utf8')
    const tx = route.indexOf('db.$transaction(async tx =>'), bill = route.indexOf('await billForReceipt(tx,'), cost = route.indexOf('await applyAverageCost(tx,')
    assert.ok(tx > 0 && bill > tx && cost > bill)
    assert.match(readFileSync('lib/stock-cost.ts', 'utf8'), /FOR UPDATE/)
  })
  it('the database records every cost change and keeps the history; costs below zero are refused from now on', () => {
    const sql = readFileSync('prisma/migrations/20261224134309_erp_stock_value/migration.sql', 'utf8')
    assert.match(sql, /AFTER UPDATE OF "costPrice" ON "Product"/)
    assert.match(sql, /AFTER INSERT ON "Product"/)
    assert.match(sql, /BEFORE UPDATE OR DELETE ON "ProductCostChange"/)
    assert.match(sql, /CHECK \("costPrice" IS NULL OR "costPrice" >= 0\) NOT VALID/)
  })
  it('the report needs reports.view; turning cost updates off needs inventory.manage', () => {
    const route = readFileSync('app/api/admin/stock-value/route.ts', 'utf8')
    assert.match(route, /export async function GET[\s\S]*?requirePermission\('reports\.view'\)/)
    assert.match(route, /export async function POST[\s\S]*?requirePermission\('inventory\.manage'\)/)
  })
})
