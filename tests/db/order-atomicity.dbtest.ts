import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Order numbers, the order, its lines, its payment record and its stock are written together or not at all
// (docs/remediation-2026-12.md, P1-F), on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `ATOM-${Date.now()}`
let db: any, inv: typeof import('@/lib/inventory'), numbers: typeof import('@/lib/order-number')
const products: string[] = []
let n = 0

async function makeProduct(stock: number) {
  const p = await db.product.create({ data: { name: `${stamp} item ${++n}`, slug: `${stamp.toLowerCase()}-${n}`, sku: `${stamp}-${n}`, basePrice: 1000, costPrice: 400, status: 'ACTIVE', inventory: { create: { quantity: stock } } }, include: { inventory: true } })
  products.push(p.id)
  return p
}
const shelf = async (id: string) => (await db.inventoryItem.findFirst({ where: { productId: id, variantId: null } }))

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  inv = await import('@/lib/inventory')
  numbers = await import('@/lib/order-number')
})

after(async () => {
  const orders = (await db.order.findMany({ where: { orderNumber: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: orders } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: orders } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: orders } } })
  await db.order.deleteMany({ where: { id: { in: orders } } })
  const items = (await db.inventoryItem.findMany({ where: { productId: { in: products } }, select: { id: true } })).map((r: any) => r.id)
  await db.inventoryMovement.deleteMany({ where: { inventoryId: { in: items } } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: products } } })
  await db.product.deleteMany({ where: { id: { in: products } } })
  await db.$disconnect?.()
})

// The same steps checkout takes (app/api/checkout/route.ts): stock, then the order with its lines and payment record.
async function placeOrder(lines: Array<{ product: any; qty: number }>, orderNumber: string) {
  return db.$transaction(async (tx: any) => {
    for (const l of lines) await inv.reserveStock(tx, l.product, null, l.qty, orderNumber)
    return tx.order.create({ data: {
      orderNumber, email: 'buyer@example.com', status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod: 'COD', fulfillmentStatus: 'UNFULFILLED', currency: 'USD',
      subtotal: 1000, grandTotal: 1000, shippingAddressJson: '{}',
      items: { create: lines.map(l => ({ productId: l.product.id, name: l.product.name, sku: l.product.sku, quantity: l.qty, unitPrice: 1000, totalPrice: 1000 * l.qty, unitCost: l.product.costPrice })) },
      paymentTransactions: { create: { provider: 'checkout', status: 'created', amount: 1000, currency: 'USD' } },
    } })
  })
}

describe('orders are written whole', () => {
  it('30 orders numbered at once all get different numbers', async () => {
    const got = await Promise.all(Array.from({ length: 30 }, () => numbers.nextOrderNumber()))
    assert.equal(new Set(got).size, 30)
    assert.ok(got.every(v => /^\d+$/.test(v)), 'counted numbers, not the fallback')
  })

  it('a checkout that fails part-way keeps no order, no lines, no payment record and no held stock', async () => {
    const a = await makeProduct(5)
    const b = await makeProduct(0)
    const orderNumber = `${stamp}-fail`
    await assert.rejects(placeOrder([{ product: a, qty: 2 }, { product: b, qty: 1 }], orderNumber))
    assert.equal(await db.order.count({ where: { orderNumber } }), 0)
    assert.equal((await shelf(a.id)).reserved, 0, 'the first line\'s stock is not held')
    assert.equal(await db.paymentTransaction.count({ where: { order: { orderNumber } } }), 0)
  })

  it('a checkout that succeeds has its lines (with cost), its payment record and its stock together', async () => {
    const a = await makeProduct(5)
    const order = await placeOrder([{ product: a, qty: 2 }], `${stamp}-ok`)
    const full = await db.order.findUnique({ where: { id: order.id }, include: { items: true, paymentTransactions: true } })
    assert.equal(full.items.length, 1)
    assert.equal(full.items[0].unitCost, 400)
    assert.equal(full.paymentTransactions.length, 1)
    assert.equal((await shelf(a.id)).reserved, 2)
  })

  it('two orders racing for the last unit: one is placed whole, the other leaves nothing', async () => {
    const a = await makeProduct(1)
    const results = await Promise.allSettled([placeOrder([{ product: a, qty: 1 }], `${stamp}-race-1`), placeOrder([{ product: a, qty: 1 }], `${stamp}-race-2`)])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal(await db.order.count({ where: { orderNumber: { startsWith: `${stamp}-race` } } }), 1)
    assert.equal((await shelf(a.id)).reserved, 1)
  })
})
