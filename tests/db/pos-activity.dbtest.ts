import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// "My sales" at the POS and the admin's POS day report (lib/pos-activity.ts, docs/pos-day-report-2026-12.md), on a real
// PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (ACT-<stamp>) and removes them afterwards. Other test files may write POS rows on
// the same day at the same time, so the day report is checked for this file's rows and for totals that match its own
// lists, never for exact day totals.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `ACT-${Date.now()}`
const T1 = 'act-test-terminal-1', T2 = 'act-test-terminal-2'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth'), activity: typeof import('@/lib/pos-activity'), tz: typeof import('@/lib/admin-datetime'), storeTz: typeof import('@/lib/store-timezone')
let productId = '', registerA = '', registerB = '', cashier: any, other: any, manager: any, customer: any, shiftA = '', shiftB = ''
const orders: any[] = []

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  activity = await import('@/lib/pos-activity'); tz = await import('@/lib/admin-datetime'); storeTz = await import('@/lib/store-timezone')
  productId = (await db.product.create({ data: { name: `${stamp} mug`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, costPrice: 800, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = async (tag: string, role: string, name: string, phone: string | null = null) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, phone, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  cashier = await make('cashier', 'SUPPORT', 'Rana Act'); other = await make('other', 'SUPPORT', 'Sami Act'); manager = await make('manager', 'MANAGER', 'Nadim Act'); customer = await make('customer', 'CUSTOMER', 'Layla Haddad', '+961 71 000 111')
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  registerA = (await db.posRegister.create({ data: { name: `${stamp} A` } })).id
  registerB = (await db.posRegister.create({ data: { name: `${stamp} B` } })).id
  shiftA = (await shifts.openShift(cashier.id, { registerId: registerA, terminalId: T1, openingUsd: 10_000, openingLbp: 0 })).id
  shiftB = (await shifts.openShift(other.id, { registerId: registerB, terminalId: T2, openingUsd: 5_000, openingLbp: 0 })).id

  let n = 0
  const sale = async (actor: any, terminalId: string, extra: object, total = 2000, limits: object = { canDiscount: true, discountLimit: null }) => {
    const out = await pos.createPosSale(actor, { clientRef: `${stamp}-${++n}`, terminalId, expectedTotal: total, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: total }], ...extra } as any, limits as any)
    orders.push(out.order); return out.order
  }
  await sale(cashier, T1, {})                                                                                     // cash
  await sale(cashier, T1, { tenders: [{ method: 'CARD', amount: 2000 }], customer: { accountId: customer.id } })  // card, to a customer
  // 20% off with a 10% limit: a manager approves it.
  await sale(cashier, T1, { discount: { type: 'percent', value: 20 }, approval: { managerId: manager.id, pin: '482916' } }, 1600, { canDiscount: true, discountLimit: 10 })
  await sale(other, T2, {})                                                                                       // someone else's sale
  const first = orders[0]
  const item = await db.orderItem.findFirst({ where: { orderId: first.id }, select: { id: true } })
  await returns.createPosReturn(cashier, { clientRef: `${stamp}-r1`, terminalId: T1, orderNumber: first.orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'DAMAGED' }], reason: 'Damaged or faulty', expectedValue: 2000, refundMethod: 'CASH' } as any, T1)
  await shifts.addMovement(cashier.id, T1, { type: 'CASH_OUT', currency: 'USD', amount: 500, reason: 'Cleaning supplies' }, manager.id)
})

after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shiftId: { in: [shiftA, shiftB] } } })
  await db.posShift.deleteMany({ where: { registerId: { in: [registerA, registerB] } } })
  await db.posRegister.deleteMany({ where: { id: { in: [registerA, registerB] } } })
  await db.posManagerPin.deleteMany({ where: { userId: manager?.id } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, other?.id, manager?.id, customer?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

describe('My sales at the POS', () => {
  it('lists only the cashier\'s own shift: their sales, return and cash out, with totals that match the list', async () => {
    const mine = await activity.myActivity(cashier.id, 'shift', shiftA)
    assert.deepEqual(mine.sales.map((s: any) => s.number).sort(), orders.slice(0, 3).map(o => o.orderNumber).sort())
    assert.equal(mine.returns.length, 1)
    assert.equal(mine.returns[0].items[0].condition, 'DAMAGED')
    assert.equal(mine.movements.length, 1)
    assert.equal(mine.movements[0].approvedBy, 'Nadim Act')
    assert.equal(mine.totals.sales, 3)
    assert.equal(mine.totals.gross, 2000 + 2000 + 1600)
    assert.equal(mine.totals.discounts, 400)
    assert.equal(mine.totals.refunds, 2000)
    assert.equal(mine.totals.net, 5600 - 2000)
    assert.equal(mine.totals.byMethod.CASH, 3600)
    assert.equal(mine.totals.byMethod.CARD, 2000)
    assert.equal(mine.totals.damaged, 1)
    // The drawer is counted blind: nothing here says what it should hold.
    assert.doesNotMatch(JSON.stringify(mine), /expected/i)
    assert.equal(mine.shifts.length, 1)
    assert.equal(mine.shifts[0].current, true)
  })

  it('shows a customer only as a short name, never their email or phone', async () => {
    const mine = await activity.myActivity(cashier.id, 'shift', shiftA)
    const toCustomer = mine.sales.find((s: any) => s.customer)
    assert.deepEqual(toCustomer?.customer, { name: 'Layla H.', email: null, phone: null })
    assert.doesNotMatch(JSON.stringify(mine), /71 000 111|haddad|example\.com/i)
  })

  it('never shows another cashier\'s work, and "today" covers the cashier\'s shifts of the day', async () => {
    const theirs = await activity.myActivity(other.id, 'shift', shiftB)
    assert.deepEqual(theirs.sales.map((s: any) => s.number), [orders[3].orderNumber])
    assert.equal(theirs.returns.length, 0)
    assert.equal(theirs.movements.length, 0)
    // Asking with someone else's shift id gives nothing.
    const sneaky = await activity.myActivity(other.id, 'shift', shiftA)
    assert.equal(sneaky.sales.length, 0)
    const today = await activity.myActivity(cashier.id, 'today', shiftA)
    assert.ok(today.shifts.some((s: any) => s.id === shiftA))
    assert.ok(!today.shifts.some((s: any) => s.id === shiftB))
    assert.equal(today.totals.sales, 3)
  })
})

describe('the POS day report', () => {
  it('has every sale, return, cash movement and shift of the day, the customer, and who approved what', async () => {
    const day = tz.zonedDayKey(new Date(), await storeTz.getStoreTimezone())
    const r = await activity.posDayReport(day)
    for (const o of orders) assert.ok(r.sales.some(s => s.number === o.orderNumber), `sale ${o.orderNumber} listed`)
    assert.ok(r.returns.some(x => x.orderNumber === orders[0].orderNumber && x.cashier === 'Rana Act'))
    assert.ok(r.movements.some(m => m.reason === 'Cleaning supplies' && m.approvedBy === 'Nadim Act'))
    const a = r.shifts.find(s => s.id === shiftA)!, b = r.shifts.find(s => s.id === shiftB)!
    assert.equal(a.cashier, 'Rana Act'); assert.equal(a.sales, 3); assert.equal(a.counted, null)
    assert.equal(b.cashier, 'Sami Act'); assert.equal(b.sales, 1)
    // The owner sees the customer in full.
    assert.equal(r.sales.find(s => s.number === orders[1].orderNumber)?.customer?.name, 'Layla Haddad')
    // Approvals: the discount and the cash out, each with the manager.
    assert.ok(r.approvals.some(x => x.what === `Discount on sale #${orders[2].orderNumber}` && x.approvedBy === 'Nadim Act' && x.amount === 400))
    assert.ok(r.approvals.some(x => x.what.includes('Cleaning supplies') && x.approvedBy === 'Nadim Act'))
    // Totals match the listed rows, and the timeline is in order and holds the shifts opening.
    assert.equal(r.totals.gross, r.sales.reduce((n, s) => n + s.total, 0))
    assert.equal(r.totals.refunds, r.returns.reduce((n, x) => n + x.amount, 0))
    assert.equal(r.totals.sales, r.summary.summary.sales)
    assert.deepEqual(r.timeline.map(e => e.at), r.timeline.map(e => e.at).sort())
    assert.ok(r.timeline.some(e => e.kind === 'open' && e.text.includes(`${stamp} A`)))
  })

  it('shows the drawer once the shift ends, and refuses a malformed day', async () => {
    await shifts.closeShift(other.id, T2, { countedUsd: 5_000 + 2000, countedLbp: 0 }, async () => null)
    const r = await activity.posDayReport(tz.zonedDayKey(new Date(), await storeTz.getStoreTimezone()))
    const b = r.shifts.find(s => s.id === shiftB)!
    assert.equal(b.status, 'CLOSED')
    assert.deepEqual(b.counted, { usd: 7000, lbp: 0 })
    assert.equal(b.difference?.cents, 0)
    assert.ok(r.timeline.some(e => e.kind === 'close' && e.text.includes('drawer exact')))
    await assert.rejects(activity.posDayReport('2026-13-45'), /Choose a day/)
    await assert.rejects(activity.posDayReport('yesterday'), /Choose a day/)
  })
})
