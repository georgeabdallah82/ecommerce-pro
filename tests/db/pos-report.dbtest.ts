import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Reports › POS on a real PostgreSQL (docs/pos-reports-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Other test files sell at the same time, so only this file's own cashier, register and product are checked.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RPT-${Date.now()}`
const T = 'rpt-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), report: typeof import('@/lib/pos-report')
let productId = '', registerId = '', cashier: any
const LIMITS = { canDiscount: true, discountLimit: null }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); report = await import('@/lib/pos-report')
  productId = (await db.product.create({ data: { name: `${stamp} vase`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, costPrice: 800, status: 'ACTIVE', inventory: { create: { quantity: 20 } } } })).id
  cashier = await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: `${stamp} cashier`, role: 'SUPPORT', passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true } })
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })
})
after(async () => {
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  if (cashier) await db.user.deleteMany({ where: { id: cashier.id } })
  await db.$disconnect?.()
})

describe('till report on a real database', () => {
  it('keeps the cost with each sale, and reports sales, refunds and profit per cashier, register and product', async () => {
    const { order } = await pos.createPosSale(cashier, { clientRef: `${stamp}-1`, terminalId: T, expectedTotal: 4000, lines: [{ productId, quantity: 2 }], tenders: [{ method: 'CARD', amount: 4000 }] } as any, LIMITS)
    const item = await db.orderItem.findFirst({ where: { orderId: order.id } })
    assert.equal(item.unitCost, 800)
    // The cost changes later: the sale keeps the old one.
    await db.product.update({ where: { id: productId }, data: { costPrice: 1500 } })
    await returns.createPosReturn(cashier, { clientRef: `${stamp}-r1`, terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2000, refundMethod: 'CARD' } as any, T)
    const now = new Date()
    const r = await report.tillReport({ since: new Date(now.getTime() - 3600_000), until: new Date(now.getTime() + 3600_000) })
    const mine = r.cashiers.find(c => c.name === `${stamp} cashier`)!
    assert.deepEqual([mine.sales, mine.gross, mine.refunds, mine.net], [1, 4000, 2000, 2000])
    assert.equal(r.registers.find(x => x.name === `${stamp} till`)!.net, 2000)
    const vase = r.products.find(p => p.productId === productId)!
    // Sold 2 at 8.00, one came back sellable: cost 8.00. Net 20.00, profit 12.00.
    assert.deepEqual([vase.units, vase.returned, vase.net, vase.cost, vase.profit], [2, 1, 2000, 800, 1200])
    assert.ok(r.methods.some(x => x.method === 'CARD'))
  })
})
