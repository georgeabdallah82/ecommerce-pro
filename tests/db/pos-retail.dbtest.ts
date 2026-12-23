import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Customers, store credit and gift cards at the POS on a real PostgreSQL (docs/pos-retail-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (RTL-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RTL-${Date.now()}`
const T = 'rtl-test-terminal-1'
const PHONE = `70${String(Date.now()).slice(-6)}`
// The staff account's phone differs from the customer's in the last digit only (never the same number, whatever the clock says).
const STAFF_PHONE = `${PHONE.slice(0, -1)}${(Number(PHONE.slice(-1)) + 1) % 10}`
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), bal: typeof import('@/lib/pos-balances'), receipt: typeof import('@/lib/pos-receipt')
let productId = '', giftProductId = '', registerId = '', cashier: any, customer: any, staff: any
const cardIds: string[] = []
const LIMITS = { canDiscount: true, discountLimit: null }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); bal = await import('@/lib/pos-balances'); receipt = await import('@/lib/pos-receipt')
  productId = (await db.product.create({ data: { name: `${stamp} candle`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  giftProductId = (await db.product.create({ data: { name: `${stamp} gift card`, slug: `${stamp.toLowerCase()}-gift`, sku: `${stamp}-GIFT`, basePrice: 5000, status: 'ACTIVE', giftCard: true, trackInventory: false } })).id
  const make = (tag: string, role: string, phone: string | null) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `Layla ${tag} Haddad`, role, phone, passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier', 'SUPPORT', null); customer = await make('customer', 'CUSTOMER', `+961 ${PHONE}`); staff = await make('staff', 'SUPPORT', `+961 ${STAFF_PHONE}`)
  await db.walletTransaction.create({ data: { userId: customer.id, amount: 3000, currency: 'USD', type: 'REFUND', reason: 'test credit', referenceId: `${stamp}-seed` } })
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })
})
after(async () => {
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true, items: { select: { id: true } } } })
  const ids = orders.map((o: any) => o.id)
  await db.giftCard.deleteMany({ where: { OR: [{ id: { in: cardIds } }, { id: { in: orders.flatMap((o: any) => o.items.map((i: any) => `giftcard-order-${i.id}`)) } }] } })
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
  await db.product.deleteMany({ where: { id: { in: [productId, giftProductId] } } })
  await db.walletTransaction.deleteMany({ where: { userId: customer?.id } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, customer?.id, staff?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

let n = 0
const ref = () => `${stamp}-${++n}`
const sell = (extra: object, total = 2000) => pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: total, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: total }], ...extra } as any, LIMITS)
const card = async (balance: number) => { const code = `${stamp.replace(/\D/g, '').slice(-10)}${String(++n).padStart(10, '0')}`.slice(0, 20).match(/.{5}/g)!.join('-'); const c = await db.giftCard.create({ data: { code, last4: code.slice(-4), initialAmount: balance, balance, currency: 'USD' } }); cardIds.push(c.id); return c }
const credit = () => bal.storeCredit(db, customer.id, 'USD')

describe('customers, store credit and gift cards at the POS', () => {
  it('finds a customer by the whole phone, with a short name, masked contact and store credit; never a staff account', async () => {
    const found = await bal.findCustomers(PHONE, 'USD')
    assert.equal(found.length, 1)
    assert.equal(found[0].id, customer.id)
    assert.equal(found[0].name, 'Layla H.')
    assert.doesNotMatch(found[0].email + found[0].phone, new RegExp(PHONE.slice(0, 5)))
    assert.equal(found[0].storeCredit, 3000)
    assert.deepEqual(await bal.findCustomers(STAFF_PHONE, 'USD'), [])
    await assert.rejects(pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 2000, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 2000 }], customer: { accountId: staff.id } } as any, LIMITS), /not available/)
  })

  it('store credit pays, the sale goes to the customer, and it cannot be spent twice', async () => {
    const { order } = await sell({ customer: { accountId: customer.id }, tenders: [{ method: 'STORE_CREDIT', amount: 2000 }] })
    assert.equal(order.userId, customer.id)
    assert.equal(order.paymentMethod, 'WALLET')
    assert.equal(await credit(), 1000)
    await assert.rejects(sell({ customer: { accountId: customer.id }, tenders: [{ method: 'STORE_CREDIT', amount: 2000 }] }), (e: any) => e.code === 'BALANCE_CHANGED')
    await assert.rejects(sell({ tenders: [{ method: 'STORE_CREDIT', amount: 2000 }] }), /Find the customer first/)
    // Two payments of the last 10.00 at the same moment: one wins.
    const both = await Promise.allSettled([sell({ customer: { accountId: customer.id }, tenders: [{ method: 'STORE_CREDIT', amount: 1000 }, { method: 'CASH', amount: 1000 }] }), sell({ customer: { accountId: customer.id }, tenders: [{ method: 'STORE_CREDIT', amount: 1000 }, { method: 'CASH', amount: 1000 }] })])
    assert.equal(both.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal(await credit(), 0)
  })

  it('a refund can go to store credit for a customer\'s sale, never for a walk-in sale', async () => {
    const { order } = await sell({ customer: { accountId: customer.id } })
    const item = await db.orderItem.findFirst({ where: { orderId: order.id } })
    await returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2000, refundMethod: 'STORE_CREDIT' } as any, T)
    assert.equal(await credit(), 2000)
    const walkIn = (await sell({})).order
    const wItem = await db.orderItem.findFirst({ where: { orderId: walkIn.id } })
    await assert.rejects(returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: walkIn.orderNumber, items: [{ orderItemId: wItem.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2000, refundMethod: 'STORE_CREDIT' } as any, T), /no customer account/)
  })

  it('a gift card pays from its balance, once; a refund goes back onto the same card', async () => {
    const c = await card(2500)
    const plain = c.code.replace(/-/g, '').toLowerCase()
    const { order } = await sell({ giftCard: { code: plain }, tenders: [{ method: 'GIFT_CARD', amount: 2000 }] })
    assert.equal((await db.giftCard.findUnique({ where: { id: c.id } })).balance, 500)
    const t = JSON.parse(order.tendersJson).tenders[0]
    assert.deepEqual([t.method, t.amount, t.giftCardId, t.last4], ['GIFT_CARD', 2000, c.id, c.last4])
    await assert.rejects(sell({ giftCard: { code: c.code }, tenders: [{ method: 'GIFT_CARD', amount: 2000 }] }), /only 5\.00 left/)
    await assert.rejects(sell({ tenders: [{ method: 'GIFT_CARD', amount: 2000 }] }), /gift card code/)
    const item = await db.orderItem.findFirst({ where: { orderId: order.id } })
    await returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2000, refundMethod: 'GIFT_CARD' } as any, T)
    assert.equal((await db.giftCard.findUnique({ where: { id: c.id } })).balance, 2500)
  })

  it('two sales spending the same gift card at the same moment: one wins', async () => {
    const c = await card(2000)
    const both = await Promise.allSettled([sell({ giftCard: { code: c.code }, tenders: [{ method: 'GIFT_CARD', amount: 2000 }] }), sell({ giftCard: { code: c.code }, tenders: [{ method: 'GIFT_CARD', amount: 2000 }] })])
    assert.equal(both.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal((await db.giftCard.findUnique({ where: { id: c.id } })).balance, 0)
  })

  it('a gift card sold at the POS becomes a real card on the receipt; it cannot pay for itself, nor be returned at the POS', async () => {
    const result = await pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 5000, lines: [{ productId: giftProductId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 5000 }] } as any, LIMITS) as any
    assert.equal(result.giftCards.length, 1)
    assert.equal(result.giftCards[0].balance, 5000)
    const r = await receipt.buildReceipt({ id: result.order.id })
    assert.equal(r!.giftCards[0].code, result.giftCards[0].code)
    const c = await card(9000)
    await assert.rejects(pos.createPosSale(cashier, { clientRef: ref(), terminalId: T, expectedTotal: 5000, lines: [{ productId: giftProductId, quantity: 1 }], giftCard: { code: c.code }, tenders: [{ method: 'GIFT_CARD', amount: 5000 }] } as any, LIMITS), /cannot pay for another gift card/)
    const item = await db.orderItem.findFirst({ where: { orderId: result.order.id } })
    await assert.rejects(returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: result.order.orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 5000, refundMethod: 'CASH' } as any, T), /gift card cannot be returned/)
  })

  it('a sale whose gift card is refused keeps nothing: no order, no stock taken', async () => {
    const c = await card(100)
    const before = (await db.inventoryItem.findFirst({ where: { productId } })).quantity
    const count = await db.order.count({ where: { clientRef: { startsWith: stamp } } })
    await assert.rejects(sell({ giftCard: { code: c.code }, tenders: [{ method: 'GIFT_CARD', amount: 2000 }] }))
    assert.equal(await db.order.count({ where: { clientRef: { startsWith: stamp } } }), count)
    assert.equal((await db.inventoryItem.findFirst({ where: { productId } })).quantity, before)
  })
})
