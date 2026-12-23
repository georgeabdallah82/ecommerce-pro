import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// A manager ends a shift a cashier left open (lib/pos-shift.ts managerCloseShift, docs/pos-manager-close-2026-12.md),
// on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (MGR-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `MGR-${Date.now()}`
const T1 = 'mgr-test-terminal-1', T2 = 'mgr-test-terminal-2'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), activity: typeof import('@/lib/pos-activity'), tz: typeof import('@/lib/admin-datetime'), storeTz: typeof import('@/lib/store-timezone')
let productId = '', registerId = '', cashier: any, relief: any, manager: any
let n = 0
const LIMITS = { canDiscount: true, discountLimit: null }
const sell = (who: any, terminalId: string) => pos.createPosSale(who, { clientRef: `${stamp}-${++n}`, terminalId, expectedTotal: 2000, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 2000 }] } as any, LIMITS)
const open = (who: any, terminalId: string) => shifts.openShift(who.id, { registerId, terminalId, openingUsd: 5000, openingLbp: 0 })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); activity = await import('@/lib/pos-activity'); tz = await import('@/lib/admin-datetime'); storeTz = await import('@/lib/store-timezone')
  productId = (await db.product.create({ data: { name: `${stamp} lamp`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = (tag: string, role: string, name: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier', 'SUPPORT', 'Rana Mgr'); relief = await make('relief', 'SUPPORT', 'Sami Mgr'); manager = await make('manager', 'MANAGER', 'Nadim Mgr')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} counter` } })).id
})

after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shift: { registerId } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, relief?.id, manager?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

describe('a manager ends a shift a cashier left open', () => {
  let shiftId = ''
  it('needs a reason, and refuses an unknown shift', async () => {
    shiftId = (await open(cashier, T1)).id
    await sell(cashier, T1)
    await assert.rejects(shifts.managerCloseShift(manager.id, shiftId, { countedUsd: 7000, countedLbp: 0, note: '' }), /Say why/)
    await assert.rejects(shifts.managerCloseShift(manager.id, 'no-such-shift', { countedUsd: 7000, countedLbp: 0, note: 'Cashier left' }), /not found/)
    await assert.rejects(shifts.managerCloseShift(manager.id, shiftId, { countedUsd: -1, countedLbp: 0, note: 'Cashier left' }), /amount in dollars/)
    // Nothing changed: still open, the cashier can still sell.
    assert.equal((await db.posShift.findUnique({ where: { id: shiftId } })).status, 'OPEN')
  })

  it('closes it with the count, recorded as ended by the manager; an exact drawer needs no approval', async () => {
    const closed = await shifts.managerCloseShift(manager.id, shiftId, { countedUsd: 7000, countedLbp: 0, note: 'Cashier left at 4 pm' })
    assert.equal(closed.status, 'CLOSED')
    assert.equal(closed.closedById, manager.id)
    assert.equal(closed.expectedUsd, 7000)
    assert.equal(closed.countedUsd, 7000)
    assert.equal(closed.closeApprovedById, null)
    assert.equal(closed.closeNote, 'Cashier left at 4 pm')
    assert.equal(closed.registerOpenKey, null)
    assert.equal(closed.cashierOpenKey, null)
    const report = await shifts.shiftReport(shiftId)
    assert.equal(report!.shift.closedBy, 'Nadim Mgr')
    assert.equal(report!.shift.cashier, 'Rana Mgr')
    assert.equal(report!.difference!.cents, 0)
  })

  it('then the cashier cannot sell on it, the register is free for someone else, and it cannot be ended twice', async () => {
    await assert.rejects(sell(cashier, T1), (e: any) => /open|closed/i.test(e.message))
    assert.equal(await shifts.activeShift(cashier.id), null)
    await assert.rejects(shifts.managerCloseShift(manager.id, shiftId, { countedUsd: 7000, countedLbp: 0, note: 'again' }), /already closed/)
    const reliefShift = await open(relief, T2)
    assert.equal(reliefShift.status, 'OPEN')
    await sell(relief, T2)
  })

  it('ends a stepped-away shift too; a difference above the tolerance is approved by the manager ending it', async () => {
    await shifts.setSuspended(relief.id, T2, true)
    const closed = await shifts.managerCloseShift(manager.id, (await shifts.activeShift(relief.id))!.id, { countedUsd: 5000, countedLbp: 0, note: 'Left early, drawer short' })
    assert.equal(closed.expectedUsd, 7000)
    assert.equal(closed.countedUsd - closed.expectedUsd, -2000)
    assert.equal(closed.closeApprovedById, manager.id)
  })

  it('the day report shows who ended which shift, and why', async () => {
    const r = await activity.posDayReport(tz.zonedDayKey(new Date(), await storeTz.getStoreTimezone()))
    const mine = r.shifts.filter(s => s.register === `${stamp} counter`)
    assert.equal(mine.length, 2)
    for (const s of mine) assert.equal(s.closedBy, 'Nadim Mgr')
    assert.ok(r.timeline.some(e => e.kind === 'close' && e.text.startsWith("Nadim Mgr ended Rana Mgr's shift") && e.text.includes('Cashier left at 4 pm')))
    assert.ok(r.approvals.some(a => a.what.startsWith("Ended Sami Mgr's shift") && a.approvedBy === 'Nadim Mgr'))
  })
})
