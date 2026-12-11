import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

// The shop's till on a real PostgreSQL (docs/till-2026-12.md), with sales that really arrive at the same moment:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (TILL-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `TILL-${Date.now()}`
let db: any, pos: typeof import('@/lib/pos')
let productId = '', cashier: { id: string; name: string; email: string }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  pos = await import('@/lib/pos')
  productId = (await db.product.create({ data: { name: `${stamp} mug`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1250, status: 'ACTIVE', inventory: { create: { quantity: 3 } } } })).id
  cashier = await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Till test', role: 'SUPPORT', passwordHash: 'x' }, select: { id: true, name: true, email: true } })
})

after(async () => {
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true, orderNumber: true } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: orders.map((o: any) => o.id) } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: orders.map((o: any) => o.id) } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: orders.map((o: any) => o.id) } } })
  await db.order.deleteMany({ where: { id: { in: orders.map((o: any) => o.id) } } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: cashier.id } })
  await db.$disconnect?.()
})

const sale = (ref: string) => ({ clientRef: `${stamp}-${ref}`, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 2000 }] })
const stock = async () => db.inventoryItem.findFirst({ where: { productId }, select: { quantity: true, reserved: true } })

describe('the till on a real database', () => {
  it('a sale sent five times at once is recorded once, and its stock leaves the shelf once', async () => {
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => pos.createPosSale(cashier, sale('same'), { canDiscount: false })))
    const numbers = new Set(results.filter(r => r.status === 'fulfilled').map(r => (r as PromiseFulfilledResult<any>).value.order.orderNumber))
    assert.equal(numbers.size, 1, JSON.stringify(results.map(r => r.status === 'rejected' ? String(r.reason) : r.value.order.orderNumber)))
    assert.equal(await db.order.count({ where: { clientRef: `${stamp}-same` } }), 1)
    const order = await db.order.findFirst({ where: { clientRef: `${stamp}-same` } })
    assert.equal(order.channel, 'pos'); assert.equal(order.status, 'DELIVERED'); assert.equal(order.paymentStatus, 'PAID'); assert.equal(order.paymentMethod, 'CASH')
    assert.deepEqual(JSON.parse(order.tendersJson), { tenders: [{ method: 'CASH', amount: 1250 }], cashReceived: 2000, change: 750 })
    assert.deepEqual(await stock(), { quantity: 2, reserved: 0 })
  })

  it('three different sales for the last two on the shelf: two go through, one is refused, nothing is left held', async () => {
    const results = await Promise.allSettled(['a', 'b', 'c'].map(ref => pos.createPosSale(cashier, sale(ref), { canDiscount: false })))
    const ok = results.filter(r => r.status === 'fulfilled')
    const refused = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]
    assert.equal(ok.length, 2, JSON.stringify(results.map(r => r.status === 'rejected' ? String(r.reason) : 'ok')))
    assert.equal(refused.length, 1)
    assert.match(String(refused[0].reason?.message), /Not enough stock/)
    assert.deepEqual(await stock(), { quantity: 0, reserved: 0 })
  })
})
