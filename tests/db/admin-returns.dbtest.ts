import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Admin returns (lib/returns.ts alreadyReturnedQuantities), on a real PostgreSQL. An admin return with restock writes a
// return record AND a "Customer return" stock movement for the same units; both used to be added, so a second return
// of the rest of the line was refused as "exceeds the quantity purchased".
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/admin-returns.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `ARET-${Date.now()}`
let db: any, returns: typeof import('@/lib/returns'), shop: typeof import('@/lib/shop-stock')
let productId = '', orderId = '', orderNumber = '', itemId = '', legacyOrderId = '', legacyNumber = '', legacyItemId = ''

async function makeOrder(n: string) {
  const order = await db.order.create({ data: {
    orderNumber: n, email: `${stamp.toLowerCase()}@example.com`, subtotal: 3000, discountTotal: 0, shippingTotal: 0, taxTotal: 0, grandTotal: 3000, currency: 'USD',
    status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: 'COD', shippingAddressJson: '{}', clientRef: `${stamp}-${n}`,
    items: { create: [{ productId, variantId: null, name: `${stamp} bowl`, sku: stamp, quantity: 3, unitPrice: 1000, totalPrice: 3000 }] },
  }, include: { items: true } })
  return { id: order.id, number: order.orderNumber, itemId: order.items[0].id }
}
// What the admin return route writes, in one transaction: the restock, then the return record.
async function adminReturn(order: { id: string; number: string; itemId: string }, quantity: number) {
  await db.$transaction(async (tx: any) => {
    const already = await returns.alreadyReturnedQuantities(tx, order.id, order.number)
    const orderRow = await tx.order.findUnique({ where: { id: order.id }, include: { items: true, paymentTransactions: true } })
    const normalized = returns.normalizeReturnItems(orderRow, [{ orderItemId: order.itemId, quantity }], already)
    await returns.restockReturnEntries(tx, normalized, order.number, 'Changed mind')
    await tx.returnRequest.create({ data: { orderId: order.id, status: 'RECEIVED', reason: 'Changed mind', refundAmount: 0, restock: true, receivedAt: new Date(), items: { create: normalized.map((x: any) => ({ orderItemId: x.orderItemId, productId: x.item.productId, variantId: x.item.variantId, quantity: x.quantity })) } } })
  })
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  returns = await import('@/lib/returns'); shop = await import('@/lib/shop-stock')
  shop.setShopLocationForTests(null)
  productId = (await db.product.create({ data: { name: `${stamp} bowl`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 10 } } } })).id
  const o = await makeOrder(`${Date.now()}`.slice(-9)); orderId = o.id; orderNumber = o.number; itemId = o.itemId
  const l = await makeOrder(`${Date.now() + 1}`.slice(-9)); legacyOrderId = l.id; legacyNumber = l.number; legacyItemId = l.itemId
})

after(async () => {
  shop.setShopLocationForTests(undefined)
  const only = (...ids: string[]) => ({ in: ids.filter(Boolean) })
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: only(orderId, legacyOrderId) } } })
  await db.returnRequest.deleteMany({ where: { orderId: only(orderId, legacyOrderId) } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: only(productId) } } })
  await db.orderItem.deleteMany({ where: { orderId: only(orderId, legacyOrderId) } })
  await db.order.deleteMany({ where: { id: only(orderId, legacyOrderId) } })
  await db.inventoryItem.deleteMany({ where: { productId: only(productId) } })
  await db.product.deleteMany({ where: { id: only(productId) } })
})

describe('admin returns count each unit once', () => {
  it('a second admin return of the rest of a line goes through; more than was bought is still refused', async () => {
    const order = { id: orderId, number: orderNumber, itemId }
    await adminReturn(order, 1)
    const counted = await db.$transaction((tx: any) => returns.alreadyReturnedQuantities(tx, orderId, orderNumber))
    assert.equal(counted.get(itemId), 1, 'the first return counts once, not twice')
    await adminReturn(order, 2)
    assert.equal((await db.$transaction((tx: any) => returns.alreadyReturnedQuantities(tx, orderId, orderNumber))).get(itemId), 3)
    await assert.rejects(adminReturn(order, 1), /exceeds the quantity purchased/)
    assert.equal((await db.inventoryItem.findFirst({ where: { productId } })).quantity, 13, 'all 3 back on the shelf, once each')
  })

  it('a return made before return records existed (a restock movement only) still counts', async () => {
    const row = await db.inventoryItem.findFirst({ where: { productId } })
    await db.inventoryMovement.create({ data: { inventoryId: row.id, type: 'RETURN', quantity: 2, reason: `Customer return ${legacyItemId}: old return`, referenceId: legacyNumber } })
    assert.equal((await db.$transaction((tx: any) => returns.alreadyReturnedQuantities(tx, legacyOrderId, legacyNumber))).get(legacyItemId), 2)
    await assert.rejects(adminReturn({ id: legacyOrderId, number: legacyNumber, itemId: legacyItemId }, 2), /exceeds the quantity purchased/)
    await adminReturn({ id: legacyOrderId, number: legacyNumber, itemId: legacyItemId }, 1)
  })
})
