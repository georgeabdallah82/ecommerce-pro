import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Offline cash sales (lib/pos-offline.ts, docs/pos-offline-2026-12.md), on a real PostgreSQL: a sale kept on the till
// while the internet was down is recorded as it happened, once, with anything that changed since listed for a manager.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/pos-offline.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `OFF-${Date.now()}`
const T = 'offline-test-terminal-1'
const PRICE = 1500
let db: any, offline: typeof import('@/lib/pos-offline'), shifts: typeof import('@/lib/pos-shift'), shop: typeof import('@/lib/shop-stock')
let productId = '', registerId = '', register2 = '', shiftId = '', closedShift = '', cashier: any, other: any
let n = 0
const ref = () => `${stamp}-${++n}`
const shelf = async () => (await db.inventoryItem.findFirst({ where: { productId } })).quantity

const sale = (over: Record<string, any> = {}) => ({
  clientRef: ref(), terminalId: T, offline: { madeAt: new Date(Date.now() - 60 * 60_000).toISOString(), shiftId },
  lines: [{ productId, variantId: null, quantity: 2, unitPrice: PRICE }], discount: 0, expectedTotal: 2 * PRICE,
  tenders: [{ method: 'CASH', amount: 5000 }], rate: null, changeCurrency: 'USD', note: '', ...over,
})

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  offline = await import('@/lib/pos-offline'); shifts = await import('@/lib/pos-shift'); shop = await import('@/lib/shop-stock')
  shop.setShopLocationForTests(null)
  const auth = await import('@/lib/auth')
  productId = (await db.product.create({ data: { name: `${stamp} jar`, slug: stamp.toLowerCase(), sku: stamp, basePrice: PRICE, costPrice: 600, status: 'ACTIVE', inventory: { create: { quantity: 5 } } } })).id
  const make = async (tag: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} test`, role: 'SUPPORT', passwordHash: await auth.hashPassword('cashier-password-1') }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier'); other = await make('other')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  register2 = (await db.posRegister.create({ data: { name: `${stamp} till 2` } })).id
  shiftId = (await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })).id
  // A register this cashier closed earlier today (a sale sent late arrives after it).
  closedShift = (await db.posShift.create({ data: { registerId: register2, cashierId: cashier.id, terminalId: T, status: 'CLOSED', openedAt: new Date(Date.now() - 5 * 3600_000), closedAt: new Date(Date.now() - 2 * 3600_000), openingUsd: 0, openingLbp: 0 } })).id
})

after(async () => {
  shop.setShopLocationForTests(undefined)
  // Every delete names what this test made (an id never set would otherwise mean "every row").
  const only = (...ids: string[]) => ({ in: ids.filter(Boolean) })
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.auditLog.deleteMany({ where: { entityId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: only(productId) } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shiftId: only(shiftId, closedShift) } })
  await db.posShift.deleteMany({ where: { registerId: only(registerId, register2) } })
  await db.posRegister.deleteMany({ where: { id: only(registerId, register2) } })
  await db.inventoryItem.deleteMany({ where: { productId: only(productId) } })
  await db.product.deleteMany({ where: { id: only(productId) } })
  await db.user.deleteMany({ where: { id: only(cashier?.id, other?.id) } })
})

describe('offline cash sales', () => {
  it('records the sale as it happened: its time, its register, the cash, the stock off the shelf', async () => {
    const input = sale()
    const { order, replay, flags } = await offline.recordOfflineSale(cashier, input as any, { discountLimit: 20 })
    assert.equal(replay, false); assert.deepEqual(flags, [])
    assert.equal(order.createdAt.toISOString(), input.offline.madeAt)
    assert.equal(order.posShiftId, shiftId); assert.equal(order.grandTotal, 3000); assert.equal(order.paymentStatus, 'PAID')
    const t = JSON.parse(order.tendersJson)
    assert.equal(t.cashReceived, 5000); assert.equal(t.change, 2000); assert.equal(t.drawer.usdIn, 5000); assert.equal(t.drawer.usdOut, 2000)
    assert.equal(t.offline.madeAt, input.offline.madeAt)
    assert.equal(await shelf(), 3)
    // Sent again (the answer was lost): the same sale, nothing taken twice.
    const again = await offline.recordOfflineSale(cashier, input as any, { discountLimit: 20 })
    assert.equal(again.replay, true); assert.equal(again.order.id, order.id); assert.equal(await shelf(), 3)
    // Another cashier sending that reference learns nothing.
    await assert.rejects(offline.recordOfflineSale(other, input as any, { discountLimit: 20 }), /another POS or cashier/)
  })

  it('a price changed since, a discount above the limit, stock the shelf no longer had: recorded, and flagged', async () => {
    const { order, flags } = await offline.recordOfflineSale(cashier, sale({ lines: [{ productId, variantId: null, quantity: 5, unitPrice: 1200 }], discount: 2000, expectedTotal: 4000, tenders: [{ method: 'CASH', amount: 4000 }] }) as any, { discountLimit: 20 })
    assert.equal(order.grandTotal, 4000)
    assert.equal(flags.length, 3, flags.join(' | '))
    assert.match(flags.join(' '), /charged 12\.00; its price is now 15\.00/)
    assert.match(flags.join(' '), /above the 20%/)
    assert.match(flags.join(' '), /2 sold that the shop's stock no longer had/)
    assert.equal(await shelf(), 0, 'the 3 left were taken; never below zero')
    // The activity log is written in the background (lib/audit.ts), so the request never waits on it: wait for the row.
    let audit: any = null
    for (let i = 0; i < 50 && !audit; i++) { audit = await db.auditLog.findFirst({ where: { action: 'pos.offline_sale', entityId: order.id } }); if (!audit) await new Promise(r => setTimeout(r, 100)) }
    assert.ok(audit, 'the offline sale is in the activity log')
    assert.equal(JSON.parse(audit.metadataJson).flags.length, 3)
  })

  it('pounds at the rate the till showed; a register closed before the sale arrived is flagged', async () => {
    await db.inventoryItem.updateMany({ where: { productId }, data: { quantity: 5 } })
    const { order, flags } = await offline.recordOfflineSale(cashier, sale({ offline: { madeAt: new Date(Date.now() - 3 * 3600_000).toISOString(), shiftId: closedShift }, lines: [{ productId, variantId: null, quantity: 1, unitPrice: PRICE }], expectedTotal: PRICE, tenders: [{ method: 'CASH_LBP', amount: 1_350_000 }], rate: 90_000, changeCurrency: 'LBP' }) as any, { discountLimit: 20 })
    const t = JSON.parse(order.tendersJson)
    assert.equal(t.drawer.lbpIn, 1_350_000); assert.equal(t.rate, 90_000)
    assert.ok(flags.some(f => /after its register was closed/.test(f)), flags.join(' | '))
  })

  it('refuses what a till never keeps offline, and changes nothing', async () => {
    const before = await shelf()
    const refused = [
      sale({ tenders: [{ method: 'CARD', amount: 3000 }] }),
      sale({ customer: { accountId: other.id } }),
      sale({ coupon: 'SAVE10' }),
      sale({ offline: { madeAt: new Date().toISOString(), shiftId: 'not-a-shift' } }),
      sale({ expectedTotal: 2999 }),
      sale({ tenders: [{ method: 'CASH', amount: 1000 }] }),
    ]
    for (const input of refused) await assert.rejects(offline.recordOfflineSale(cashier, input as any, { discountLimit: 20 }))
    assert.equal(await shelf(), before)
    // Another cashier's register.
    await assert.rejects(offline.recordOfflineSale(other, sale() as any, { discountLimit: 20 }), /not from your register/)
  })
})
