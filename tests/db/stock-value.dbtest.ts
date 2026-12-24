import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Stock value and true cost (lib/stock-cost.ts, lib/stock-value-server.ts, docs/erp-stock-value-2026-12.md), on a real
// PostgreSQL: weighted average from deliveries, two deliveries at once, the cost history the database writes, its
// protection, and the report's sales numbers.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/stock-value.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `SVAL${Date.now().toString(36)}`
let db: any, cost: typeof import('@/lib/stock-cost'), report: typeof import('@/lib/stock-value-server')
let n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return String(e?.message || e) } }

async function product(costPrice: number | null, quantity: number) {
  n++
  return db.product.create({ data: { name: `${stamp} item ${n}`, slug: `${stamp.toLowerCase()}-${n}`, sku: `${stamp}-${n}`, basePrice: 2000, costPrice, status: 'ACTIVE', inventory: { create: { quantity } } } })
}
// What the receipt route does: add the stock, then average the cost, in one transaction.
async function deliver(productId: string, quantity: number, unitCost: number, reference = `PO-${stamp}`) {
  return db.$transaction(async (tx: any) => {
    const item = await tx.inventoryItem.findFirst({ where: { productId } })
    await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: { increment: quantity } } })
    return cost.applyAverageCost(tx, { reference, lines: [{ productId, quantity, unitCost }] })
  })
}
const costOf = async (id: string) => (await db.product.findUnique({ where: { id }, select: { costPrice: true } })).costPrice

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  cost = await import('@/lib/stock-cost'); report = await import('@/lib/stock-value-server')
  await db.setting.deleteMany({ where: { key: 'inventory.averageCost' } })
})

describe('weighted average cost from deliveries', () => {
  it('10 on hand at 10.00 + 10 arriving at 20.00 = 15.00, and the history says why', async () => {
    const p = await product(1000, 10)
    await deliver(p.id, 10, 2000, 'PO-AVG-1')
    assert.equal(await costOf(p.id), 1500)
    const h = await db.productCostChange.findMany({ where: { productId: p.id }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(h.map((r: any) => [r.source, r.oldCost, r.newCost]), [['edit', null, 1000], ['receipt', 1000, 1500]])
    assert.deepEqual([h[1].reference, h[1].quantityOnHand, h[1].quantityReceived, h[1].receivedUnitCost], ['PO-AVG-1', 10, 10, 2000])
  })

  it('no cost yet: the delivery sets it; a delivery at cost 0 changes nothing', async () => {
    const p = await product(null, 0)
    await deliver(p.id, 5, 700)
    assert.equal(await costOf(p.id), 700)
    await deliver(p.id, 5, 0)
    assert.equal(await costOf(p.id), 700)
  })

  it('two deliveries of the same product at the same moment are averaged one after the other', async () => {
    const p = await product(1000, 10)
    await Promise.all([deliver(p.id, 10, 2000), deliver(p.id, 20, 4000)])
    // Either order gives the same end: (10x10 + 10x20 + 20x40) / 40 = 27.50
    assert.equal(await costOf(p.id), 2750)
    assert.equal(await db.productCostChange.count({ where: { productId: p.id, source: 'receipt' } }), 2)
  })

  it('turned off: deliveries leave the cost alone', async () => {
    const p = await product(1000, 10)
    await db.setting.upsert({ where: { key: 'inventory.averageCost' }, create: { key: 'inventory.averageCost', value: 'false' }, update: { value: 'false' } })
    try { await deliver(p.id, 10, 3000) } finally { await db.setting.deleteMany({ where: { key: 'inventory.averageCost' } }) }
    assert.equal(await costOf(p.id), 1000)
  })

  it('a later change in the same transaction is not labelled as the delivery', async () => {
    const p = await product(1000, 10)
    await db.$transaction(async (tx: any) => {
      await tx.inventoryItem.updateMany({ where: { productId: p.id }, data: { quantity: { increment: 10 } } })
      await cost.applyAverageCost(tx, { reference: 'PO-LABEL', lines: [{ productId: p.id, quantity: 10, unitCost: 3000 }] })
      await tx.product.update({ where: { id: p.id }, data: { costPrice: 1234 } })
    })
    const h = await db.productCostChange.findMany({ where: { productId: p.id }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(h.map((r: any) => [r.source, r.reference, r.newCost]), [['edit', null, 1000], ['receipt', 'PO-LABEL', 2000], ['edit', null, 1234]])
  })
})

describe('the database keeps the cost history', () => {
  it('every edit is recorded, whatever made it; the history cannot be changed or deleted; costs below zero are refused', async () => {
    const p = await product(500, 1)
    await db.$executeRawUnsafe(`UPDATE "Product" SET "costPrice" = 650 WHERE id = '${p.id}'`)
    await db.$executeRawUnsafe(`UPDATE "Product" SET "costPrice" = 650, name = name || ' x' WHERE id = '${p.id}'`)
    const rows = await db.productCostChange.findMany({ where: { productId: p.id }, orderBy: { createdAt: 'asc' } })
    assert.deepEqual(rows.map((r: any) => r.newCost), [500, 650], 'an update that leaves the cost alone adds nothing')
    assert.match(await refusal(db.$executeRawUnsafe(`DELETE FROM "ProductCostChange" WHERE "productId" = '${p.id}'`)) || '', /never changed or deleted/)
    assert.match(await refusal(db.$executeRawUnsafe(`UPDATE "ProductCostChange" SET "newCost" = 1 WHERE "productId" = '${p.id}'`)) || '', /never changed or deleted/)
    assert.match(await refusal(db.product.update({ where: { id: p.id }, data: { costPrice: -1 } })) || '', /costPrice_not_negative|check constraint/)
  })
})

describe('the report', () => {
  it('counts last sale and units sold in 90 days from real orders, leaving out cancelled ones', async () => {
    const p = await product(400, 9)
    const order = (status: string, quantity: number, daysAgo: number) => db.order.create({ data: {
      orderNumber: `${stamp}${++n}`, email: `${stamp.toLowerCase()}@example.com`, subtotal: 2000 * quantity, discountTotal: 0, shippingTotal: 0, taxTotal: 0, grandTotal: 2000 * quantity,
      currency: 'USD', status, paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: 'COD', shippingAddressJson: '{}', createdAt: new Date(Date.now() - daysAgo * 86_400_000),
      items: { create: [{ productId: p.id, name: p.name, sku: p.sku, quantity, unitPrice: 2000, totalPrice: 2000 * quantity, unitCost: 400 }] },
    } })
    await order('DELIVERED', 3, 10)
    await order('DELIVERED', 2, 120)
    await order('CANCELLED', 50, 1)
    const r = await report.loadStockValue()
    const row = r.rows.find(x => x.id === p.id)!
    assert.deepEqual([row.onHand, row.value, row.daysSinceSale, row.sold90, row.band], [9, 3600, 10, 3, 'selling'])
  })
})
