import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Admin › POS lists over any dates (lib/pos-history.ts, docs/pos-hub-2026-12.md), on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (HIS-<stamp>) and removes them afterwards. Other files may write POS rows on the
// same days, so every check filters to this file's cashier or sale numbers.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `HIS-${Date.now()}`
const T = 'his-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth'), history: typeof import('@/lib/pos-history'), tz: typeof import('@/lib/admin-datetime'), storeTz: typeof import('@/lib/store-timezone')
let productId = '', registerId = '', shiftId = '', cashier: any, manager: any, rateId = ''
const sales: any[] = []
let today = '', CASHIER = '', REGISTER = ''

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  history = await import('@/lib/pos-history'); tz = await import('@/lib/admin-datetime'); storeTz = await import('@/lib/store-timezone')
  today = tz.zonedDayKey(new Date(), await storeTz.getStoreTimezone())
  productId = (await db.product.create({ data: { name: `${stamp} vase`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = async (tag: string, role: string, name: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  CASHIER = `Hiba ${stamp}`; REGISTER = `${stamp} till`
  cashier = await make('cashier', 'SUPPORT', CASHIER); manager = await make('manager', 'MANAGER', `Maya ${stamp}`)
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  registerId = (await db.posRegister.create({ data: { name: REGISTER } })).id
  shiftId = (await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })).id
  let n = 0
  const sale = async (extra: object, total = 2000, limits: object = { canDiscount: true, discountLimit: null }) => { const o = (await pos.createPosSale(cashier, { clientRef: `${stamp}-${++n}`, terminalId: T, expectedTotal: total, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: total }], ...extra } as any, limits as any)).order; sales.push(o); return o }
  await sale({})
  await sale({ tenders: [{ method: 'CARD', amount: 2000 }] })
  await sale({ tenders: [{ method: 'CASH', amount: 1000 }, { method: 'CARD', amount: 1000 }] })
  await sale({ discount: { type: 'percent', value: 25 }, approval: { managerId: manager.id, pin: '482916' } }, 1500, { canDiscount: true, discountLimit: 10 })
  const item = await db.orderItem.findFirst({ where: { orderId: sales[1].id }, select: { id: true } })
  await returns.createPosReturn(cashier, { clientRef: `${stamp}-r1`, terminalId: T, orderNumber: sales[1].orderNumber, items: [{ orderItemId: item.id, quantity: 1, condition: 'SELLABLE' }], reason: 'Wrong size', expectedValue: 2000, refundMethod: 'CARD' } as any, T)
  await shifts.addMovement(cashier.id, T, { type: 'PETTY_CASH', currency: 'USD', amount: 300, reason: `Coffee ${stamp}` }, manager.id)
  rateId = (await db.posExchangeRate.create({ data: { lbpPerUsd: 89_750, setById: manager.id, note: stamp, effectiveAt: new Date() } })).id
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
  await db.posCashMovement.deleteMany({ where: { shiftId } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.posExchangeRate.deleteMany({ where: { id: rateId } })
  await db.posManagerPin.deleteMany({ where: { userId: manager?.id } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, manager?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

const range = () => ({ from: tz.addCalendarDays(today, -6), to: today })

describe('Admin › POS lists over any dates', () => {
  it('closed invoices: filter by cashier, register, method and search; totals match the rows', async () => {
    const all = await history.posHistory('invoices', { ...range(), cashier: CASHIER }) as any
    assert.deepEqual(all.rows.map((r: any) => r.number).sort(), sales.map(s => s.orderNumber).sort())
    assert.ok(all.options.cashiers.includes(CASHIER) && all.options.registers.includes(REGISTER))
    assert.equal(all.totals.sales, 4)
    assert.equal(all.totals.gross, 2000 * 3 + 1500)
    assert.equal(all.totals.discounts, 500)
    assert.ok(all.rows[0].at >= all.rows[all.rows.length - 1].at, 'newest first')
    const card = await history.posHistory('invoices', { ...range(), cashier: CASHIER, method: 'CARD' }) as any
    assert.deepEqual(card.rows.map((r: any) => r.number).sort(), [sales[1].orderNumber, sales[2].orderNumber].sort())
    const one = await history.posHistory('invoices', { ...range(), q: `#${sales[3].orderNumber}` }) as any
    assert.deepEqual(one.rows.map((r: any) => r.number), [sales[3].orderNumber])
    assert.equal(one.rows[0].discountApprovedBy, `Maya ${stamp}`)
    const reg = await history.posHistory('invoices', { ...range(), register: REGISTER }) as any
    assert.equal(reg.rows.length, 4)
  })

  it('closed returns and payments: one line per payment and per refund, totals by method', async () => {
    const r = await history.posHistory('returns', { ...range(), cashier: CASHIER }) as any
    assert.equal(r.rows.length, 1)
    assert.equal(r.rows[0].orderNumber, sales[1].orderNumber)
    assert.equal(r.totals.refunds, 2000)
    assert.equal((await history.posHistory('returns', { ...range(), cashier: CASHIER, method: 'CASH' }) as any).rows.length, 0)
    const p = await history.posHistory('payments', { ...range(), cashier: CASHIER }) as any
    assert.equal(p.rows.length, 5 + 1, '5 payments (one split in two) and 1 refund')
    assert.equal(p.totals.taken, 7500)
    assert.equal(p.totals.refunded, 2000)
    assert.equal(p.totals.net, 5500)
    assert.deepEqual(p.totals.byMethod.CARD, { taken: 3000, refunded: 2000, net: 1000, lbp: 0, count: 3 })
    assert.equal(p.totals.byMethod.CASH.taken, 4500)
    const refunds = p.rows.filter((x: any) => x.type === 'Refund')
    assert.equal(refunds.length, 1); assert.equal(refunds[0].amount, -2000)
  })

  it('manager activity: the discount, the petty cash and the rate change, filtered by person and type', async () => {
    const a = await history.posHistory('activity', { ...range(), cashier: `Maya ${stamp}` }) as any
    const kinds = a.rows.map((x: any) => x.kind)
    assert.ok(kinds.includes('discount') && kinds.includes('cash') && kinds.includes('rate'), kinds.join(','))
    assert.ok(a.rows.every((x: any) => x.approvedBy === `Maya ${stamp}` || x.cashier === `Maya ${stamp}`))
    assert.ok(a.rows.some((x: any) => x.kind === 'cash' && x.what.includes(`Coffee ${stamp}`) && x.cashier === CASHIER))
    assert.ok(a.rows.some((x: any) => x.kind === 'rate' && x.what.includes('89,750')))
    const onlyRates = await history.posHistory('activity', { ...range(), cashier: `Maya ${stamp}`, kind: 'rate' }) as any
    assert.ok(onlyRates.rows.length >= 1 && onlyRates.rows.every((x: any) => x.kind === 'rate'))
  })

  it('refuses bad dates and unknown lists', async () => {
    await assert.rejects(history.posHistory('invoices', { from: '2026-01-01', to: '2026-12-01' }), /92 days or fewer/)
    await assert.rejects(history.posHistory('invoices', { from: today, to: tz.addCalendarDays(today, -1) }), /before the start/)
    await assert.rejects(history.posHistory('invoices', { from: 'last week', to: today }), /Choose the dates/)
    await assert.rejects(history.posHistory('everything' as any, range()), /Unknown list/)
  })
})
