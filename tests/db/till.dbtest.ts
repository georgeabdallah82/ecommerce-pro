import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The shop's till on a real PostgreSQL (docs/till-2026-12.md), with sales that really arrive at the same moment:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (TILL-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `TILL-${Date.now()}`
const TERMINAL = 'till-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos')
let productId = '', cashier: { id: string; name: string; email: string; role: any }, registerId = ''

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos')
  productId = (await db.product.create({ data: { name: `${stamp} mug`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1250, status: 'ACTIVE', inventory: { create: { quantity: 3 } } } })).id
  cashier = await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Till test', role: 'SUPPORT', passwordHash: 'x' }, select: { id: true, name: true, email: true, role: true } })
  // Every sale belongs to the cashier's open register (lib/pos-shift.ts).
  registerId = (await db.posRegister.create({ data: { name: `${stamp} register` } })).id
  await (await import('@/lib/pos-shift')).openShift(cashier.id, { registerId, terminalId: TERMINAL, openingUsd: 0, openingLbp: 0 })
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
  await db.posCashMovement.deleteMany({ where: { shift: { registerId } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.user.deleteMany({ where: { id: cashier.id } })
  await db.$disconnect?.()
})

const sale = (ref: string, extra: object = {}) => ({ clientRef: `${stamp}-${ref}`, terminalId: TERMINAL, expectedTotal: 1250, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 2000 }], ...extra })
const LIMITS = { canDiscount: false, discountLimit: 20 }
const stock = async () => db.inventoryItem.findFirst({ where: { productId }, select: { quantity: true, reserved: true } })

describe('the POS on a real database', () => {
  it('a sale sent five times at once is recorded once, and its stock leaves the shelf once', async () => {
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => pos.createPosSale(cashier, sale('same'), LIMITS)))
    const numbers = new Set(results.filter(r => r.status === 'fulfilled').map(r => (r as PromiseFulfilledResult<any>).value.order.orderNumber))
    assert.equal(numbers.size, 1, JSON.stringify(results.map(r => r.status === 'rejected' ? String(r.reason) : r.value.order.orderNumber)))
    assert.equal(await db.order.count({ where: { clientRef: `${stamp}-same` } }), 1)
    const order = await db.order.findFirst({ where: { clientRef: `${stamp}-same` } })
    assert.equal(order.channel, 'pos'); assert.equal(order.status, 'DELIVERED'); assert.equal(order.paymentStatus, 'PAID'); assert.equal(order.paymentMethod, 'CASH')
    const paid = JSON.parse(order.tendersJson)
    assert.deepEqual({ tenders: paid.tenders, cashReceived: paid.cashReceived, change: paid.change, changeCurrency: paid.changeCurrency }, { tenders: [{ method: 'CASH', amount: 1250 }], cashReceived: 2000, change: 750, changeCurrency: 'USD' })
    assert.deepEqual(paid.drawer, { usdIn: 2000, usdOut: 750, lbpIn: 0, lbpOut: 0 })
    assert.ok(order.posShiftId, 'the sale belongs to the open register')
    assert.deepEqual(await stock(), { quantity: 2, reserved: 0 })
  })

  it('three different sales for the last two on the shelf: two go through, one is refused, nothing is left held', async () => {
    const results = await Promise.allSettled(['a', 'b', 'c'].map(ref => pos.createPosSale(cashier, sale(ref), LIMITS)))
    const ok = results.filter(r => r.status === 'fulfilled')
    const refused = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]
    assert.equal(ok.length, 2, JSON.stringify(results.map(r => r.status === 'rejected' ? String(r.reason) : 'ok')))
    assert.equal(refused.length, 1)
    assert.match(String(refused[0].reason?.message), /Not enough stock/)
    assert.equal(refused[0].reason?.name, 'UserError', 'the cashier gets a plain message, not a generic error')
    assert.deepEqual(await stock(), { quantity: 0, reserved: 0 })
  })

  it("a reference is the cashier's and till's own: another cashier or till is refused and learns nothing", async () => {
    const other = { ...cashier, id: `${cashier.id}-other` }
    await assert.rejects(pos.createPosSale(other, sale('same'), LIMITS), /belongs to another POS or cashier/)
    await assert.rejects(pos.createPosSale(cashier, sale('same', { terminalId: 'another-terminal-9' }), LIMITS), /belongs to another POS or cashier/)
    assert.deepEqual(await pos.saleStatus(other.id, `${stamp}-same`, TERMINAL), { recorded: false })
    assert.equal((await pos.saleStatus(cashier.id, `${stamp}-same`, TERMINAL)).recorded, true)
    assert.deepEqual(await pos.saleStatus(cashier.id, `${stamp}-never`, TERMINAL), { recorded: false })
  })

  it('a total that is not what the server works out is refused before anything is written', async () => {
    await db.inventoryItem.updateMany({ where: { productId }, data: { quantity: 5 } })
    await assert.rejects(pos.createPosSale(cashier, sale('price', { expectedTotal: 999 }), LIMITS), /prices changed/)
    assert.equal(await db.order.count({ where: { clientRef: `${stamp}-price` } }), 0)
    assert.deepEqual(await stock(), { quantity: 5, reserved: 0 })
  })

  it('all or nothing: when the second line cannot be sold, the first line keeps its stock and no order exists', async () => {
    const other = await db.product.create({ data: { name: `${stamp} spoon`, slug: `${stamp.toLowerCase()}-spoon`, sku: `${stamp}-SP`, basePrice: 300, status: 'ACTIVE', inventory: { create: { quantity: 1 } } } })
    try {
      // Sold out between the cart check and the sale: the order is refused as one.
      await db.inventoryItem.updateMany({ where: { productId: other.id }, data: { reserved: 1 } })
      const lines = [{ productId, quantity: 2 }, { productId: other.id, quantity: 1 }]
      await assert.rejects(pos.createPosSale(cashier, sale('atomic', { lines, expectedTotal: 2800, tenders: [{ method: 'CASH', amount: 2800 }] }), LIMITS))
      assert.equal(await db.order.count({ where: { clientRef: `${stamp}-atomic` } }), 0)
      assert.deepEqual(await stock(), { quantity: 5, reserved: 0 })
    } finally {
      await db.inventoryItem.deleteMany({ where: { productId: other.id } }); await db.product.deleteMany({ where: { id: other.id } })
    }
  })

  it('two options sharing the product stock cannot together sell more than it holds', async () => {
    const shared = await db.product.create({ data: { name: `${stamp} shirt`, slug: `${stamp.toLowerCase()}-shirt`, sku: `${stamp}-SH`, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 3 } }, variants: { create: [{ name: 'S', sku: `${stamp}-SH-S`, optionJson: '{}' }, { name: 'M', sku: `${stamp}-SH-M`, optionJson: '{}' }] } }, include: { variants: true } })
    try {
      const priced = await pos.priceCart([{ productId: shared.id, variantId: shared.variants[0].id, quantity: 2 }, { productId: shared.id, variantId: shared.variants[1].id, quantity: 2 }], null, LIMITS)
      assert.equal(priced.problems.length, 1); assert.match(priced.problems[0].message, /Only 3 of .* shirt on the shelf \(its options share them\)/)
      const results = await Promise.allSettled(shared.variants.map((v: any, i: number) => pos.createPosSale(cashier, { clientRef: `${stamp}-shirt-${i}`, terminalId: TERMINAL, expectedTotal: 2000, lines: [{ productId: shared.id, variantId: v.id, quantity: 2 }], tenders: [{ method: 'CARD', amount: 2000 }] }, LIMITS)))
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
      const left = await db.inventoryItem.findFirst({ where: { productId: shared.id }, select: { quantity: true, reserved: true } })
      assert.deepEqual(left, { quantity: 1, reserved: 0 })
    } finally {
      const orders = await db.order.findMany({ where: { clientRef: { startsWith: `${stamp}-shirt` } }, select: { id: true } })
      await db.inventoryMovement.deleteMany({ where: { inventory: { productId: shared.id } } })
      for (const o of orders) { await db.orderEvent.deleteMany({ where: { orderId: o.id } }); await db.paymentTransaction.deleteMany({ where: { orderId: o.id } }); await db.orderItem.deleteMany({ where: { orderId: o.id } }) }
      await db.order.deleteMany({ where: { id: { in: orders.map((o: any) => o.id) } } })
      await db.inventoryItem.deleteMany({ where: { productId: shared.id } }); await db.productVariant.deleteMany({ where: { productId: shared.id } }); await db.product.deleteMany({ where: { id: shared.id } })
    }
  })

  it('a discount above the limit is refused; the owner (no limit) may give it', async () => {
    const big = { type: 'percent' as const, value: 50 }
    await assert.rejects(pos.createPosSale(cashier, sale('disc', { discount: big, expectedTotal: 625, tenders: [{ method: 'CASH', amount: 625 }] }), { canDiscount: true, discountLimit: 20 }), /most you can give at the POS is 20%/)
    const ok = await pos.createPosSale(cashier, sale('disc-owner', { discount: big, expectedTotal: 625, tenders: [{ method: 'CASH', amount: 625 }] }), { canDiscount: true, discountLimit: null })
    assert.equal(ok.order.discountTotal, 625)
  })
})
