import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Registers, shifts, LBP and manager PINs on a real PostgreSQL (docs/pos-registers-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (REG-<stamp>) and removes them afterwards, rates included.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `REG-${Date.now()}`
const T1 = 'reg-test-terminal-1', T2 = 'reg-test-terminal-2'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), fx: typeof import('@/lib/pos-fx'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth')
let productId = '', regA = '', regB = ''
let cashier: any, cashier2: any, manager: any
const rateIds: string[] = []
const LIMITS = { canDiscount: false, discountLimit: 20 }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); fx = await import('@/lib/pos-fx'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  productId = (await db.product.create({ data: { name: `${stamp} lamp`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = async (tag: string, role: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} test`, role, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true } })
  cashier = await make('cashier', 'SUPPORT'); cashier2 = await make('cashier2', 'SUPPORT'); manager = await make('manager', 'MANAGER')
  regA = (await db.posRegister.create({ data: { name: `${stamp} A` } })).id
  regB = (await db.posRegister.create({ data: { name: `${stamp} B` } })).id
})

after(async () => {
  const regs = [regA, regB]
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shift: { registerId: { in: regs } } } })
  await db.posShift.deleteMany({ where: { registerId: { in: regs } } })
  await db.posRegister.deleteMany({ where: { id: { in: regs } } })
  await db.posExchangeRate.deleteMany({ where: { id: { in: rateIds } } })
  await db.posManagerPin.deleteMany({ where: { userId: manager.id } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier.id, cashier2.id, manager.id] } } })
  await db.$disconnect?.()
})

let n = 0
const sale = (who: any, terminalId: string, extra: object = {}) => pos.createPosSale(who, { clientRef: `${stamp}-${++n}`, terminalId, expectedTotal: 2000, lines: [{ productId }], tenders: [{ method: 'CASH', amount: 2000 }], ...extra } as any, LIMITS)
const setRate = async (lbpPerUsd: number) => { const r = await fx.setRate(manager.id, lbpPerUsd); rateIds.push(r.id); return r }

describe('registers and shifts on a real database', () => {
  it('no sale without an open register', async () => {
    await assert.rejects(sale(cashier, T1, { lines: [{ productId, quantity: 1 }] }), /Open a register before selling/)
  })

  it('one open shift per register and per cashier', async () => {
    await shifts.openShift(cashier.id, { registerId: regA, terminalId: T1, openingUsd: 5000, openingLbp: 1_000_000 })
    await assert.rejects(shifts.openShift(cashier2.id, { registerId: regA, terminalId: T2, openingUsd: 0, openingLbp: 0 }), /already open/)
    await assert.rejects(shifts.openShift(cashier.id, { registerId: regB, terminalId: T1, openingUsd: 0, openingLbp: 0 }), /already have a register open/)
    await assert.rejects(sale(cashier, T2, { lines: [{ productId, quantity: 1 }] }), /open on another POS/)
  })

  it("the owner's example: $20 paid with $10 and 900,000 LBP at 90,000, the rate locked on the sale", async () => {
    await setRate(90_000)
    const { order } = await sale(cashier, T1, { lines: [{ productId, quantity: 1 }], rate: 90_000, tenders: [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 900_000 }] })
    assert.equal(order.lbpRate, 90_000)
    const paid = JSON.parse(order.tendersJson)
    assert.deepEqual(paid.tenders, [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 1000, lbp: 900_000 }])
    assert.deepEqual(paid.drawer, { usdIn: 1000, usdOut: 0, lbpIn: 900_000, lbpOut: 0 })
    assert.equal(order.paymentMethod, 'CASH')
  })

  it('a rate changed since the POS showed it is refused; past sales keep their rate', async () => {
    const before = await db.order.findFirst({ where: { clientRef: { startsWith: stamp }, lbpRate: 90_000 } })
    await setRate(89_500)
    await assert.rejects(sale(cashier, T1, { lines: [{ productId, quantity: 1 }], rate: 90_000, tenders: [{ method: 'CASH_LBP', amount: 1_800_000 }] }), /exchange rate is now 89,500/)
    const again = await db.order.findUnique({ where: { id: before.id } })
    assert.equal(again.lbpRate, 90_000); assert.equal(again.tendersJson, before.tendersJson)
    // At the new rate: 1,790,000 LBP for $20, change in pounds.
    const { order } = await sale(cashier, T1, { lines: [{ productId, quantity: 1 }], rate: 89_500, changeCurrency: 'LBP', tenders: [{ method: 'CASH_LBP', amount: 2_000_000 }] })
    const paid = JSON.parse(order.tendersJson)
    assert.equal(order.lbpRate, 89_500); assert.equal(paid.changeCurrency, 'LBP'); assert.equal(paid.changeLbp, 209_000, '2,000,000 LBP = $22.34; $2.34 change = 209,430 LBP, down to the 1,000 note')
  })

  it('PINs: set with the password, wrong tries counted, locked after five, the right PIN then refused until unlocked', async () => {
    await assert.rejects(approvals.setOwnPin(manager, '482916', 'wrong-password'), /password is not right/)
    await assert.rejects(approvals.setOwnPin(cashier, '482916', 'manager-password-1'), /Only staff who can approve/)
    await approvals.setOwnPin(manager, '482916', 'manager-password-1')
    const row = await db.posManagerPin.findUnique({ where: { userId: manager.id } })
    assert.ok(row.pinHash.startsWith('scrypt$') && !row.pinHash.includes('482916'), 'the PIN is stored hashed')
    assert.equal((await approvals.verifyApproval({ managerId: manager.id, pin: '482916' })).id, manager.id)
    for (let i = 0; i < 4; i++) await assert.rejects(approvals.verifyApproval({ managerId: manager.id, pin: '000001' }), /PIN is not right/)
    await assert.rejects(approvals.verifyApproval({ managerId: manager.id, pin: '000001' }), /locked for 15 minutes/)
    await assert.rejects(approvals.verifyApproval({ managerId: manager.id, pin: '482916' }), /locked/)
    await db.posManagerPin.update({ where: { userId: manager.id }, data: { lockedUntil: null, failedCount: 0 } })
    await assert.rejects(approvals.verifyApproval({ managerId: cashier.id, pin: '482916' }), /cannot approve/)
  })

  it('cash out: never more than the drawer should hold; recorded with the approving manager', async () => {
    await assert.rejects(shifts.addMovement(cashier.id, T1, { type: 'CASH_OUT', currency: 'USD', amount: 99_999_00, reason: 'too much' }, manager.id), /should only hold/)
    const m = await shifts.addMovement(cashier.id, T1, { type: 'PETTY_CASH', currency: 'USD', amount: 500, reason: 'cleaning supplies' }, manager.id)
    assert.equal(m.amount, -500); assert.equal(m.approvedById, manager.id)
    await shifts.addMovement(cashier.id, T1, { type: 'CASH_IN', currency: 'LBP', amount: 100_000, reason: 'change from the bank' }, null)
  })

  it('suspended: no sale until resumed', async () => {
    await shifts.setSuspended(cashier.id, T1, true)
    await assert.rejects(sale(cashier, T1, { lines: [{ productId, quantity: 1 }] }), /suspended/)
    await shifts.setSuspended(cashier.id, T1, false)
    await sale(cashier, T1, { lines: [{ productId, quantity: 1 }] })
  })

  it('closing: expected per currency from float, sales and movements; a difference above the tolerance needs a manager', async () => {
    const shift = (await shifts.activeShift(cashier.id))!
    const s = await shifts.summarize(db, shift)
    // Float $50 + 1,000,000 LBP; sales: $10 + 900,000 LBP; 2,000,000 LBP less 209,000 change; $20 cash; petty -$5; +100,000 LBP.
    assert.equal(s.expectedUsd, 5000 + 1000 + 2000 - 500)
    assert.equal(s.expectedLbp, 1_000_000 + 900_000 + 2_000_000 - 209_000 + 100_000)
    // $3 short: above the $1 tolerance, so the approval callback is asked, and refusing it stops the close.
    await assert.rejects(shifts.closeShift(cashier.id, T1, { countedUsd: s.expectedUsd - 300, countedLbp: s.expectedLbp }, async diff => { assert.equal(diff, -300); throw new Error('APPROVAL_REQUIRED') }), /APPROVAL_REQUIRED/)
    assert.equal((await shifts.activeShift(cashier.id))?.status, 'OPEN', 'a refused close leaves the register open')
    const closed = await shifts.closeShift(cashier.id, T1, { countedUsd: s.expectedUsd - 300, countedLbp: s.expectedLbp, note: 'short' }, async () => manager.id)
    assert.equal(closed.status, 'CLOSED'); assert.equal(closed.expectedUsd, s.expectedUsd); assert.equal(closed.countedUsd, s.expectedUsd - 300); assert.equal(closed.closeApprovedById, manager.id)
    const report = await shifts.shiftReport(closed.id)
    assert.equal(report!.difference!.usd, -300); assert.equal(report!.difference!.lbp, 0); assert.equal(report!.sales.count, 3, "three sales; the refused one is not in it")
    await assert.rejects(sale(cashier, T1, { lines: [{ productId, quantity: 1 }] }), /Open a register before selling/)
  })

  it('a sale and a close at the same moment: the sale is either counted by the close, or refused', async () => {
    await shifts.openShift(cashier2.id, { registerId: regB, terminalId: T2, openingUsd: 0, openingLbp: 0 })
    const shift = await shifts.activeShift(cashier2.id)
    const [s, c] = await Promise.allSettled([
      sale(cashier2, T2, { lines: [{ productId, quantity: 1 }] }),
      shifts.closeShift(cashier2.id, T2, { countedUsd: 0, countedLbp: 0 }, async () => null),
    ])
    const closedRow = await db.posShift.findUnique({ where: { id: shift!.id } })
    const salesInShift = await db.order.count({ where: { posShiftId: shift!.id } })
    if (c.status === 'fulfilled') {
      assert.equal(closedRow.status, 'CLOSED')
      assert.equal(closedRow.expectedUsd, salesInShift * 2000, 'whatever was sold in the shift is in its expected cash')
      assert.ok(s.status === 'rejected' || salesInShift === 1)
    } else {
      assert.match(String((c as PromiseRejectedResult).reason?.message), /count the drawer again/i)
      assert.equal(s.status, 'fulfilled'); assert.equal(closedRow.status, 'OPEN')
      await shifts.closeShift(cashier2.id, T2, { countedUsd: 2000, countedLbp: 0 }, async () => null)
    }
  })
})
