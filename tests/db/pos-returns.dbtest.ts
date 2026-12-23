import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Returns and exchanges at the POS on a real PostgreSQL (docs/pos-returns-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (RET-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RET-${Date.now()}`
const T = 'ret-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth')
let productId = '', otherId = '', registerId = ''
let cashier: any, manager: any
const LIMITS = { canDiscount: true, discountLimit: null }
const MANAGER = () => ({ managerId: manager.id, pin: '482916' })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  productId = (await db.product.create({ data: { name: `${stamp} mug`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  otherId = (await db.product.create({ data: { name: `${stamp} last one`, slug: `${stamp.toLowerCase()}-last`, sku: `${stamp}-L`, basePrice: 1500, status: 'ACTIVE', inventory: { create: { quantity: 1 } } } })).id
  const make = async (tag: string, role: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} test`, role, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  cashier = await make('cashier', 'SUPPORT'); manager = await make('manager', 'MANAGER')
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })
})

after(async () => {
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: { in: [productId, otherId] } } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shift: { registerId } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.posManagerPin.deleteMany({ where: { userId: manager.id } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: [productId, otherId] } } })
  await db.product.deleteMany({ where: { id: { in: [productId, otherId] } } })
  await db.user.deleteMany({ where: { id: { in: [cashier.id, manager.id] } } })
  await db.$disconnect?.()
})

let n = 0
const ref = () => `${stamp}-${++n}`
const sell = async (quantity: number, extra: object = {}) => (await pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 2000 * quantity, lines: [{ productId, quantity }], tenders: [{ method: 'CASH', amount: 2000 * quantity }], ...extra } as any, LIMITS)).order
const stock = async (id = productId) => (await db.inventoryItem.findFirst({ where: { productId: id } })).quantity
const lineOf = async (order: any) => (await db.orderItem.findFirst({ where: { orderId: order.id } })).id
const giveBack = (order: any, itemId: string, quantity: number, value: number, extra: object = {}) => returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: itemId, quantity, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: value, refundMethod: 'CASH', ...extra } as any, T)

describe('POS returns on a real database', () => {
  let saleA: any, itemA = ''
  it('a return gives back what the units were paid, after the discount, and puts sellable items back on the shelf', async () => {
    saleA = await sell(3, { expectedTotal: 5400, discount: { type: 'amount', value: 600 }, tenders: [{ method: 'CASH', amount: 5400 }] })
    itemA = await lineOf(saleA)
    const before = await stock()
    const { returnRequest, refund } = await giveBack(saleA, itemA, 1, 1800)
    assert.equal(returnRequest.refundAmount, 1800)
    assert.equal(returnRequest.cashierId, cashier.id)
    assert.ok(returnRequest.posShiftId)
    assert.deepEqual(refund.parts, [{ method: 'CASH', amount: 1800 }])
    assert.equal(await stock(), before + 1)
    const move = await db.inventoryMovement.findFirst({ where: { referenceId: saleA.orderNumber, type: 'RETURN' } })
    assert.equal(move.quantity, 1)
    assert.match(move.reason, /^POS return /)
    const order = await db.order.findUnique({ where: { id: saleA.id }, include: { paymentTransactions: true, events: true } })
    assert.equal(order.paymentStatus, 'PARTIALLY_REFUNDED')
    assert.ok(order.paymentTransactions.some((t: any) => t.status === 'refunded' && t.amount === 1800))
    assert.ok(order.events.some((e: any) => /Returned at the POS by cashier test/.test(e.message)))
  })

  it('a damaged item is recorded but never restocked', async () => {
    const before = await stock()
    const { returnRequest } = await returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: saleA.orderNumber, items: [{ orderItemId: itemA, quantity: 1, condition: 'DAMAGED' }], reason: 'Damaged or faulty', expectedValue: 1800, refundMethod: 'CASH' } as any, T)
    assert.equal(await stock(), before)
    const items = await db.returnItem.findMany({ where: { returnRequestId: returnRequest.id } })
    assert.deepEqual(items.map((i: any) => [i.quantity, i.condition]), [[1, 'DAMAGED']])
    assert.equal(returnRequest.restock, false)
  })

  it('never more than was bought, and the value the POS showed must be right', async () => {
    await assert.rejects(giveBack(saleA, itemA, 2, 3600), /exceeds the quantity purchased/)
    await assert.rejects(giveBack(saleA, itemA, 1, 1700), (e: any) => e.code === 'RETURN_CHANGED')
    // The last unit gives back the rest exactly: 1,800 x 3 = the 5,400 paid. The sale is then refunded in full.
    await giveBack(saleA, itemA, 1, 1800)
    const order = await db.order.findUnique({ where: { id: saleA.id } })
    assert.equal(order.paymentStatus, 'REFUNDED')
    assert.equal(order.status, 'REFUNDED')
    await assert.rejects(giveBack(saleA, itemA, 1, 0), /already refunded in full/)
  })

  it('the same return sent twice is recorded once; two returns of the last unit at once: one wins', async () => {
    const sale = await sell(1)
    const item = await lineOf(sale)
    const clientRef = ref()
    const body = { clientRef, terminalId: T, orderNumber: sale.orderNumber, items: [{ orderItemId: item, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2000, refundMethod: 'CASH' } as any
    const first = await returns.createPosReturn(cashier, body, T)
    const again = await returns.createPosReturn(cashier, body, T)
    assert.equal(again.replay, true)
    assert.equal(again.returnRequest.id, first.returnRequest.id)
    assert.equal(await db.returnRequest.count({ where: { orderId: sale.id } }), 1)

    const race = await sell(1)
    const raceItem = await lineOf(race)
    const results = await Promise.allSettled([giveBack(race, raceItem, 1, 2000), giveBack(race, raceItem, 1, 2000)])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal(await db.returnRequest.count({ where: { orderId: race.id } }), 1)
    const refunded = await db.paymentTransaction.aggregate({ where: { orderId: race.id, status: 'refunded' }, _sum: { amount: true } })
    assert.equal(refunded._sum.amount, 2000)
  })

  it('a return worth the limit or more needs a manager\'s PIN; the approver is recorded', async () => {
    const sale = await sell(2)
    const item = await lineOf(sale)
    await assert.rejects(giveBack(sale, item, 2, 4000), (e: any) => e.code === 'APPROVAL_REQUIRED')
    await assert.rejects(giveBack(sale, item, 2, 4000, { approval: { managerId: manager.id, pin: '000000' } }), (e: any) => e.code === 'APPROVAL_FAILED')
    const { returnRequest } = await giveBack(sale, item, 2, 4000, { approval: MANAGER() })
    assert.equal(returnRequest.approvedById, manager.id)
  })

  it('card and transfer refunds go back only the way the sale was paid', async () => {
    const cash = await sell(1)
    await assert.rejects(giveBack(cash, await lineOf(cash), 1, 2000, { refundMethod: 'CARD' }), /not paid by card/)
    const card = await sell(1, { tenders: [{ method: 'CARD', amount: 2000 }] })
    const { refund } = await giveBack(card, await lineOf(card), 1, 2000, { refundMethod: 'CARD' })
    assert.deepEqual(refund.drawer, { usdOut: 0, lbpOut: 0 })
  })

  it('an exchange for something dearer: the credit pays part, the customer pays the rest, in one record', async () => {
    const sale = await sell(1)
    const item = await lineOf(sale)
    const { order } = await pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 4000, lines: [{ productId, quantity: 2 }], tenders: [{ method: 'CASH', amount: 2000 }], exchange: { orderNumber: sale.orderNumber, items: [{ orderItemId: item, quantity: 1, condition: 'SELLABLE' }], reason: 'Wrong size', expectedValue: 2000 } } as any, LIMITS)
    const paid = JSON.parse(order.tendersJson)
    assert.deepEqual(paid.tenders, [{ method: 'EXCHANGE', amount: 2000 }, { method: 'CASH', amount: 2000 }])
    assert.equal(paid.exchange.fromOrderNumber, sale.orderNumber)
    assert.equal(order.grandTotal, 4000)
    const ret = await db.returnRequest.findFirst({ where: { orderId: sale.id } })
    assert.equal(ret.exchangeOrderId, order.id)
    assert.deepEqual(JSON.parse(ret.refundJson).parts, [{ method: 'EXCHANGE', amount: 2000 }])
    assert.equal((await db.order.findUnique({ where: { id: sale.id } })).paymentStatus, 'REFUNDED')
  })

  it('an exchange for something cheaper: the rest goes back in cash, out of the drawer', async () => {
    const sale = await sell(2)
    const item = await lineOf(sale)
    const { order } = await pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 2000, lines: [{ productId, quantity: 1 }], tenders: [], exchange: { orderNumber: sale.orderNumber, items: [{ orderItemId: item, quantity: 2, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 4000, refundMethod: 'CASH', approval: MANAGER() } } as any, LIMITS)
    const paid = JSON.parse(order.tendersJson)
    assert.deepEqual(paid.tenders, [{ method: 'EXCHANGE', amount: 2000 }])
    assert.deepEqual(paid.exchange.back, { method: 'CASH', amount: 2000 })
    const ret = await db.returnRequest.findFirst({ where: { orderId: sale.id } })
    assert.deepEqual(JSON.parse(ret.refundJson).drawer, { usdOut: 2000, lbpOut: 0 })
    assert.equal(ret.approvedById, manager.id)
  })

  it('an exchange whose new item is taken by another sale at the same moment keeps nothing: the return is undone too', async () => {
    const a = await sell(1), b = await sell(1)
    const [ia, ib] = [await lineOf(a), await lineOf(b)]
    const swap = (sale: any, item: string) => pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 1500, lines: [{ productId: otherId, quantity: 1 }], tenders: [], exchange: { orderNumber: sale.orderNumber, items: [{ orderItemId: item, quantity: 1, condition: 'SELLABLE' }], reason: 'Wrong item', expectedValue: 2000, refundMethod: 'CASH' } } as any, LIMITS)
    const mugsBefore = await stock()
    const results = await Promise.allSettled([swap(a, ia), swap(b, ib)])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    assert.match(String(failed.reason?.message), /Not enough stock|another sale just took it|on the shelf/)
    // Exactly one of the two sales was returned; the other is untouched, and only one mug went back on the shelf.
    const counts = [await db.returnRequest.count({ where: { orderId: a.id } }), await db.returnRequest.count({ where: { orderId: b.id } })]
    assert.deepEqual([...counts].sort(), [0, 1])
    const untouched = counts[0] === 0 ? a : b
    assert.equal((await db.order.findUnique({ where: { id: untouched.id } })).paymentStatus, 'PAID')
    assert.equal(await stock(), mugsBefore + 1)
    assert.equal(await stock(otherId), 0)
  })

  it('the shift counts refunds: cash refunds come out of what the drawer should hold', async () => {
    const shift = await db.posShift.findFirst({ where: { registerId, status: 'OPEN' } })
    const summary = await shifts.summarize(db, shift)
    const rets = await db.returnRequest.findMany({ where: { posShiftId: shift.id } })
    const cashOut = rets.reduce((sum: number, r: any) => sum + (JSON.parse(r.refundJson).drawer?.usdOut ?? 0), 0)
    assert.equal(summary.refunds, rets.reduce((sum: number, r: any) => sum + r.refundAmount, 0))
    assert.equal(summary.refundCash.usd, cashOut)
    assert.equal(summary.expectedUsd, 10_000 + summary.cashUsdNet + summary.movements.usd - cashOut)
    assert.ok(summary.refundsByMethod.CARD === 2000 && summary.refundsByMethod.EXCHANGE > 0)
    // A cash refund larger than the drawer holds is refused.
    const big = await sell(1, { tenders: [{ method: 'CARD', amount: 2000 }] })
    await db.posShift.update({ where: { id: shift.id }, data: { openingUsd: shift.openingUsd - summary.expectedUsd } })
    await assert.rejects(giveBack(big, await lineOf(big), 1, 2000), /drawer should only hold/)
    await db.posShift.update({ where: { id: shift.id }, data: { openingUsd: shift.openingUsd } })
  })

  it('looks a sale up by its number or the customer\'s phone, showing only a masked phone', async () => {
    const sale = await sell(1, { customer: { phone: '+961 70 123 456' } })
    const view = await returns.findSaleForReturn(sale.orderNumber)
    assert.equal(view!.number, sale.orderNumber)
    assert.doesNotMatch(view!.phone, /123/)
    const found = await returns.findSalesByPhone('70123456')
    assert.ok(found.some(f => f.number === sale.orderNumber))
    assert.ok(found.every(f => !('phone' in f)))
  })
})
