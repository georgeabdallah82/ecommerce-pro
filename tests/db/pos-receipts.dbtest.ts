import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Till receipts on a real PostgreSQL (docs/pos-receipts-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RCT-${Date.now()}`
const T = 'rct-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), receipts: typeof import('@/lib/pos-receipt'), access: typeof import('@/lib/order-access')
let productId = '', registerId = '', rateId = '', cashier: any, saleOrder: any, onlineOrderId = ''

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); receipts = await import('@/lib/pos-receipt'); access = await import('@/lib/order-access')
  const shifts = await import('@/lib/pos-shift')
  productId = (await db.product.create({ data: { name: `${stamp} vase`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 10 } } } })).id
  cashier = await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Rana Receipt', role: 'SUPPORT', passwordHash: 'x' }, select: { id: true, name: true, email: true, role: true } })
  registerId = (await db.posRegister.create({ data: { name: `${stamp} register` } })).id
  rateId = (await db.posExchangeRate.create({ data: { lbpPerUsd: 90_000, setById: cashier.id } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 0, openingLbp: 0 })
  saleOrder = (await pos.createPosSale(cashier, { clientRef: `${stamp}-sale`, terminalId: T, expectedTotal: 2000, rate: 90_000, lines: [{ productId, quantity: 2 }], tenders: [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 900_000 }], customer: { name: 'Layla', phone: '+961 70 123 456', email: 'layla@example.com' } } as any, { canDiscount: false, discountLimit: 20 })).order
  onlineOrderId = (await db.order.create({ data: { orderNumber: `${stamp}-WEB`, email: 'web@example.com', subtotal: 1000, grandTotal: 1000, shippingAddressJson: '{}' } })).id
})

after(async () => {
  const ids = [saleOrder?.id, onlineOrderId].filter(Boolean)
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posShift.deleteMany({ where: { registerId } }); await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.posExchangeRate.deleteMany({ where: { id: rateId } })
  await db.inventoryItem.deleteMany({ where: { productId } }); await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: cashier.id } })
  await db.$disconnect?.()
})

describe('till receipts on a real database', () => {
  it('the receipt is the sale as recorded: items, totals, both currencies and the rate', async () => {
    const r = (await receipts.buildReceipt({ orderNumber: saleOrder.orderNumber }))!
    assert.equal(r.number, saleOrder.orderNumber); assert.equal(r.cashier, 'Rana Receipt'); assert.equal(r.register, `${stamp} register`)
    assert.deepEqual(r.items, [{ name: `${stamp} vase`, sku: stamp, quantity: 2, unitPrice: 1000, total: 2000 }])
    assert.equal(r.total, 2000); assert.equal(r.rate, 90_000); assert.equal(r.lbpTotal, 1_800_000)
    assert.deepEqual(r.payments, [{ label: 'Cash USD', amount: 1000, lbp: null }, { label: 'Cash LBP', amount: 1000, lbp: 900_000 }])
    assert.deepEqual(r.received, { usd: 1000, lbp: 900_000 })
    assert.deepEqual(r.customer, { name: 'Layla', phone: '+961 •• ••• 456' })
    assert.ok(!JSON.stringify(r).includes('layla@example.com'), 'never the customer email')
  })
  it('a new rate does not change an old receipt', async () => {
    const newer = await db.posExchangeRate.create({ data: { lbpPerUsd: 95_000, setById: cashier.id } })
    try { assert.equal((await receipts.buildReceipt({ id: saleOrder.id }))!.lbpTotal, 1_800_000) } finally { await db.posExchangeRate.delete({ where: { id: newer.id } }) }
  })
  it('the customer link carries the view code of this sale only', async () => {
    const r = (await receipts.buildReceipt({ id: saleOrder.id }))!
    const token = new URL(r.link).searchParams.get('t')
    assert.equal(access.isValidOrderViewToken(saleOrder.orderNumber, token), true)
    assert.equal(access.isValidOrderViewToken(`${stamp}-WEB`, token), false)
  })
  it('an online order has no till receipt; building a receipt changes nothing', async () => {
    assert.equal(await receipts.buildReceipt({ id: onlineOrderId }), null)
    const before = await db.order.findUnique({ where: { id: saleOrder.id } })
    await receipts.buildReceipt({ id: saleOrder.id }); await receipts.buildReceipt({ orderNumber: saleOrder.orderNumber })
    const afterRow = await db.order.findUnique({ where: { id: saleOrder.id } })
    assert.equal(afterRow.updatedAt.getTime(), before.updatedAt.getTime())
    assert.equal(await db.order.count({ where: { clientRef: { startsWith: stamp } } }), 1)
  })
})
