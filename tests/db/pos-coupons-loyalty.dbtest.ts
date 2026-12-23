import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Discount codes and loyalty coins at the POS (lib/pos-coupons.ts, lib/pos-loyalty.ts,
// docs/pos-coupons-loyalty-2026-12.md) on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (CPL-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `CPL-${Date.now()}`
const code = (s: string) => `${stamp.replace(/-/g, '')}${s}`.toUpperCase()
const T = 'cpl-test-terminal-1', T2 = 'cpl-test-terminal-2'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), loyalty: typeof import('@/lib/pos-loyalty')
let productId = '', otherId = '', registerId = '', register2 = '', cashier: any, cashier2: any, customer: any
let n = 0
let savedRate: string | null = null
const LIMITS = { canDiscount: false, discountLimit: null }
const sale = (total: number, tenders: any[], extra: object = {}, who: any = cashier, terminalId = T, lines: any[] = [{ productId, quantity: total / 1000 }]) =>
  pos.createPosSale(who, { clientRef: `${stamp}-${++n}`, terminalId, expectedTotal: total, lines, tenders, ...extra } as any, LIMITS)
const coins = () => loyalty.coinBalance(db, customer.id)
const giveBack = async (order: any, method: string, value: number, quantity = 1) => {
  const item = await db.orderItem.findFirst({ where: { orderId: order.id }, select: { id: true } })
  return returns.createPosReturn(cashier, { clientRef: `${stamp}-r${++n}`, terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: value, refundMethod: method } as any, T)
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); loyalty = await import('@/lib/pos-loyalty')
  // $10 a unit.
  productId = (await db.product.create({ data: { name: `${stamp} lamp`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 500 } } } })).id
  otherId = (await db.product.create({ data: { name: `${stamp} rug`, slug: `${stamp.toLowerCase()}-rug`, sku: `${stamp}-RUG`, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 500 } } } })).id
  const make = (tag: string, role: string, name: string, phone: string | null = null) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, phone, passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier', 'SUPPORT', 'Rana Cpl'); cashier2 = await make('cashier2', 'SUPPORT', 'Sami Cpl'); customer = await make('customer', 'CUSTOMER', 'Maya Customer')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} A` } })).id
  register2 = (await db.posRegister.create({ data: { name: `${stamp} B` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 0, openingLbp: 0 })
  await shifts.openShift(cashier2.id, { registerId: register2, terminalId: T2, openingUsd: 0, openingLbp: 0 })
  await db.coupon.createMany({ data: [
    { code: code('TEN'), type: 'PERCENTAGE', value: 10 },
    { code: code('FIVE'), type: 'FIXED', value: 500, minSubtotal: 2000 },
    { code: code('ONCE'), type: 'FIXED', value: 300, oncePerCustomer: true },
    { code: code('LAST'), type: 'FIXED', value: 100, maxUses: 1 },
    { code: code('SHIP'), type: 'FREE_SHIPPING', value: 0 },
    { code: code('OLD'), type: 'FIXED', value: 100, expiresAt: new Date(Date.now() - 86_400_000) },
    { code: code('RUGONLY'), type: 'PERCENTAGE', value: 50, appliesTo: 'SPECIFIC_PRODUCTS', productIds: [otherId] },
  ] })
  savedRate = (await db.setting.findUnique({ where: { key: loyalty.LOYALTY_RATE_KEY } }))?.value ?? null
})

after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  if (savedRate === null) await db.setting.deleteMany({ where: { key: loyalty.LOYALTY_RATE_KEY } }); else await db.setting.update({ where: { key: loyalty.LOYALTY_RATE_KEY }, data: { value: savedRate } })
  await db.coinTransaction.deleteMany({ where: { userId: customer?.id } })
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: { in: [productId, otherId] } } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.coupon.deleteMany({ where: { code: { startsWith: stamp.replace(/-/g, '').toUpperCase() } } })
  await db.posShift.deleteMany({ where: { registerId: { in: [registerId, register2] } } })
  await db.posRegister.deleteMany({ where: { id: { in: [registerId, register2] } } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: [productId, otherId] } } })
  await db.product.deleteMany({ where: { id: { in: [productId, otherId] } } })
  await db.user.deleteMany({ where: { id: { in: [cashier, cashier2, customer].map(u => u?.id).filter(Boolean) } } })
  await db.$disconnect?.()
})

describe('discount codes at the POS', () => {
  it('a code takes its discount, is counted, and is kept on the sale; any cashier may use one', async () => {
    const priced = await pos.priceCart([{ productId, quantity: 2 }], null, LIMITS, { coupon: code('ten').toLowerCase() })
    assert.equal(priced.discount, 200); assert.equal(priced.total, 1800); assert.equal(priced.coupon?.code, code('TEN'))
    const { order } = await sale(1800, [{ method: 'CASH', amount: 1800 }], { coupon: code('TEN') }, cashier, T, [{ productId, quantity: 2 }])
    const o = await db.order.findUnique({ where: { id: order.id } })
    assert.equal(o.couponCode, code('TEN')); assert.equal(o.discountTotal, 200)
    assert.equal((await db.coupon.findUnique({ where: { code: code('TEN') } })).usedCount, 1)
  })

  it('the code\'s own rules: minimum spend, expiry, free delivery, products it applies to, a typo', async () => {
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('FIVE') }), /at least 20\.00/)
    assert.equal((await pos.priceCart([{ productId, quantity: 2 }], null, LIMITS, { coupon: code('FIVE') })).discount, 500)
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('OLD') }), /expired/)
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('SHIP') }), /free delivery online/)
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('RUGONLY') }), /does not apply/)
    assert.equal((await pos.priceCart([{ productId, quantity: 1 }, { productId: otherId, quantity: 1 }], null, LIMITS, { coupon: code('RUGONLY') })).discount, 500)
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('NOPE') }), /not a discount code/)
    await assert.rejects(pos.priceCart([{ productId, quantity: 2 }], { type: 'amount', value: 100 }, { canDiscount: true, discountLimit: null }, { coupon: code('TEN') }), (e: any) => e.code === 'COUPON_AND_DISCOUNT')
  })

  it('once per customer needs the customer, and refuses a second use', async () => {
    await assert.rejects(pos.priceCart([{ productId, quantity: 1 }], null, LIMITS, { coupon: code('ONCE') }), (e: any) => e.code === 'COUPON_NEEDS_CUSTOMER')
    await sale(700, [{ method: 'CASH', amount: 700 }], { coupon: code('ONCE'), customer: { accountId: customer.id } }, cashier, T, [{ productId, quantity: 1 }])
    await assert.rejects(sale(700, [{ method: 'CASH', amount: 700 }], { coupon: code('ONCE'), customer: { accountId: customer.id } }, cashier, T, [{ productId, quantity: 1 }]), /already used this code/)
  })

  it('a code at its last use goes to one sale only, even from two tills at once', async () => {
    const results = await Promise.allSettled([
      sale(900, [{ method: 'CASH', amount: 900 }], { coupon: code('LAST') }, cashier, T, [{ productId, quantity: 1 }]),
      sale(900, [{ method: 'CASH', amount: 900 }], { coupon: code('LAST') }, cashier2, T2, [{ productId, quantity: 1 }]),
    ])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.match((results.find(r => r.status === 'rejected') as any).reason.message, /used up|used as many times/)
    assert.equal((await db.coupon.findUnique({ where: { code: code('LAST') } })).usedCount, 1)
  })
})

describe('loyalty coins at the POS', () => {
  let earnedSale: any
  it('off by default: no coins are earned until the owner sets a rate', async () => {
    await db.setting.deleteMany({ where: { key: loyalty.LOYALTY_RATE_KEY } })
    const before = await coins()
    await sale(1000, [{ method: 'CASH', amount: 1000 }], { customer: { accountId: customer.id } })
    assert.equal(await coins(), before)
    assert.equal(loyalty.parseLoyaltyRate('-3'), 0); assert.equal(loyalty.parseLoyaltyRate('500'), 100); assert.equal(loyalty.parseLoyaltyRate('abc'), 0)
  })

  it('earned on money paid, at the rate, only with the customer on the sale', async () => {
    await db.setting.upsert({ where: { key: loyalty.LOYALTY_RATE_KEY }, create: { key: loyalty.LOYALTY_RATE_KEY, value: '5' }, update: { value: '5' } })
    const before = await coins()
    earnedSale = (await sale(4000, [{ method: 'CASH', amount: 2000 }, { method: 'CARD', amount: 2000 }], { customer: { accountId: customer.id } })).order
    assert.equal(await coins(), before + 200, '$40 at 5 coins per $1')
    const walkIn = await coins()
    await sale(1000, [{ method: 'CASH', amount: 1000 }])
    assert.equal(await coins(), walkIn, 'nobody on the sale: nobody earns')
  })

  it('coins pay like store credit, 1 coin per cent, never more than the customer has, and earn nothing themselves', async () => {
    const before = await coins()
    await assert.rejects(sale(1000, [{ method: 'COINS', amount: 1000 }]), /Find the customer first/)
    await assert.rejects(sale(100_000, [{ method: 'COINS', amount: 100_000 }], { customer: { accountId: customer.id } }, cashier, T, [{ productId, quantity: 100 }]), (e: any) => e.code === 'BALANCE_CHANGED')
    const { order } = await sale(1000, [{ method: 'COINS', amount: 200 }, { method: 'CASH', amount: 800 }], { customer: { accountId: customer.id } })
    assert.equal(await coins(), before - 200 + 40, 'spent 200, earned 5 × $8 on the cash')
    // Coins never come back as more coins than were paid.
    await assert.rejects(giveBack(order, 'COINS', 1000), /coins/)
    // Returned for cash: only the $8 paid in cash comes back as cash; the 200 coins come back as coins, and the 40 coins
    // earned on it go. Coins never turn into cash.
    const mid = await coins()
    const r = await giveBack(order, 'CASH', 1000)
    assert.deepEqual(r.refund.parts, [{ method: 'CASH', amount: 800 }, { method: 'COINS', amount: 200 }])
    assert.equal(r.refund.drawer.usdOut, 800)
    assert.equal(await coins(), mid + 200 - 40)
  })

  it('a return takes back the coins earned on what came back, never below zero', async () => {
    const before = await coins()
    await giveBack(earnedSale, 'CASH', 1000)
    assert.equal(await coins(), before - 50, 'a quarter of the $40 sale came back: a quarter of the 200 coins')
    // The customer spends every coin (online, say), then returns two more: nothing is taken below zero.
    const left = await coins()
    if (left > 0) await db.coinTransaction.create({ data: { userId: customer.id, amount: -left, type: 'REDEMPTION', reason: 'test: spent online', referenceId: `${stamp}-spent` } })
    assert.equal(await coins(), 0)
    await giveBack(earnedSale, 'CASH', 2000, 2)
    assert.equal(await coins(), 0)
    // Never more taken back than was earned on the sale: 50 + nothing = at most 200.
    const taken = await db.coinTransaction.aggregate({ where: { userId: customer.id, type: 'CLAWBACK' }, _sum: { amount: true } })
    assert.ok(-Number(taken._sum.amount) <= 200 + 40)
  })
})
