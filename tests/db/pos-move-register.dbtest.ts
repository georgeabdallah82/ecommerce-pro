import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Moving an open register to another POS (lib/pos-shift.ts moveShift, docs/pos-move-register-2026-12.md) on a real
// PostgreSQL:   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (MOV-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `MOV-${Date.now()}`
const A = 'mov-test-terminal-a', B = 'mov-test-terminal-b'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), activity: typeof import('@/lib/pos-activity'), history: typeof import('@/lib/pos-history')
let productId = '', registerId = '', cashier: any, manager: any
let n = 0
const LIMITS = { canDiscount: false, discountLimit: null }
const sale = (terminalId: string) => pos.createPosSale(cashier, { clientRef: `${stamp}-${++n}`, terminalId, expectedTotal: 1000, lines: [{ productId, quantity: 1 }], tenders: [{ method: 'CASH', amount: 1000 }] } as any, LIMITS)
// The store's day (its own timezone), as the POS reports count it -- not the UTC date, which differs around midnight.
let storeZone = 'UTC'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: storeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  storeZone = await (await import('@/lib/store-timezone')).getStoreTimezone()
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); activity = await import('@/lib/pos-activity'); history = await import('@/lib/pos-history')
  productId = (await db.product.create({ data: { name: `${stamp} cup`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = (tag: string, role: string, name: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, passwordHash: 'not-a-real-hash' }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier', 'SUPPORT', 'Rana Mov'); manager = await make('manager', 'MANAGER', 'Maya Mov')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} Front` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: A, openingUsd: 5000, openingLbp: 0 })
})

after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  const shiftIds = (await db.posShift.findMany({ where: { registerId }, select: { id: true } })).map((s: any) => s.id)
  await db.auditLog.deleteMany({ where: { entityId: { in: shiftIds } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, manager?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

describe('moving a register to another POS', () => {
  it('before the move, the other POS cannot sell into the register', async () => {
    await sale(A)
    await assert.rejects(sale(B), (e: any) => e.code === 'OTHER_TILL')
  })

  it('moves the same shift, float and sales; the old POS stops selling at once; recorded with the approver', async () => {
    const before = await shifts.activeShift(cashier.id)
    const moved = await shifts.moveShift(cashier.id, B, manager.id)
    assert.equal(moved.id, before!.id)
    const after = await db.posShift.findUnique({ where: { id: before!.id } })
    assert.equal(after.terminalId, B); assert.equal(after.openingUsd, 5000); assert.equal(after.status, 'OPEN')
    await assert.rejects(sale(A), (e: any) => e.code === 'OTHER_TILL')
    await sale(B)
    assert.equal(await db.order.count({ where: { posShiftId: before!.id } }), 2, 'both sales are in the one shift')
    const log = await db.auditLog.findFirst({ where: { action: 'pos.shift_moved', entityId: before!.id } })
    assert.deepEqual(JSON.parse(log.metadataJson), { register: `${stamp} Front`, from: A, to: B, approvedById: manager.id })
    assert.equal(log.actorId, cashier.id)
  })

  it('refuses a move to the POS it is already on, and when no register is open', async () => {
    await assert.rejects(shifts.moveShift(cashier.id, B, manager.id), /already on this POS/)
    await assert.rejects(shifts.moveShift(manager.id, A, manager.id), /no register open/)
  })

  it('the moved register closes normally on the new POS, with both sales counted', async () => {
    const r = await shifts.shiftReport((await shifts.activeShift(cashier.id))!.id)
    assert.equal(r!.sales.count, 2)
    await assert.rejects(shifts.closeShift(cashier.id, A, { countedUsd: 7000, countedLbp: 0 }, async () => null), /No register is open on this POS/)
    const closed = await shifts.closeShift(cashier.id, B, { countedUsd: 7000, countedLbp: 0 }, async () => null)
    assert.equal(closed.status, 'CLOSED'); assert.equal(closed.expectedUsd, 7000)
  })

  it('the day report and manager activity show the move and who approved it', async () => {
    const day: any = await activity.posDayReport(today())
    assert.ok(day.timeline.some((e: any) => e.kind === 'move' && e.text === `Rana Mov moved ${stamp} Front to another POS, approved by Maya Mov`))
    assert.ok(day.approvals.some((x: any) => x.kind === 'move' && x.approvedBy === 'Maya Mov' && x.cashier === 'Rana Mov'))
    const log: any = await history.posHistory('activity', { from: today(), to: today(), kind: 'move' })
    assert.ok(log.rows.some((x: any) => x.what === `Moved ${stamp} Front to another POS` && x.approvedBy === 'Maya Mov'))
  })
})
