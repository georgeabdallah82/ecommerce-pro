import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Prices changed at the POS on a real PostgreSQL (docs/pos-retail-2026-12.md, Phase 9):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `OVR-${Date.now()}`
const T = 'ovr-test-terminal-1'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth')
let productId = '', registerId = '', cashier: any, manager: any

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  productId = (await db.product.create({ data: { name: `${stamp} lamp`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const make = async (tag: string, role: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} test`, role, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  cashier = await make('cashier', 'SUPPORT'); manager = await make('manager', 'MANAGER')
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })
})
after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posShift.deleteMany({ where: { registerId } })
  await db.posRegister.deleteMany({ where: { id: registerId } })
  await db.posManagerPin.deleteMany({ where: { userId: manager?.id } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier?.id, manager?.id].filter(Boolean) } } })
  await db.$disconnect?.()
})

let n = 0
const sale = (line: object, extra: object = {}, opts: object = {}, actor: any = cashier) => pos.createPosSale(actor, { clientRef: `${stamp}-${++n}`, terminalId: T, expectedTotal: 1500, lines: [{ productId, quantity: 1, ...line }], tenders: [{ method: 'CASH', amount: 1500 }], ...extra } as any, { canDiscount: true, discountLimit: 20, ...opts })

describe('prices changed at the POS', () => {
  it('needs a manager\'s PIN; with it, the sale records the new price, the reason and who approved', async () => {
    await assert.rejects(sale({ price: 1500, reason: 'Damaged box' }), (e: any) => e.code === 'APPROVAL_REQUIRED')
    await assert.rejects(sale({ price: 1500, reason: 'Damaged box' }, { approval: { managerId: manager.id, pin: '000000' } }), (e: any) => e.code === 'APPROVAL_FAILED')
    const { order } = await sale({ price: 1500, reason: 'Damaged box' }, { approval: { managerId: manager.id, pin: '482916' } })
    assert.equal(order.grandTotal, 1500)
    const item = await db.orderItem.findFirst({ where: { orderId: order.id } })
    assert.equal(item.unitPrice, 1500)
    const t = JSON.parse(order.tendersJson)
    assert.deepEqual(t.overrides, [{ name: `${stamp} lamp`, from: 2000, to: 1500, quantity: 1, reason: 'Damaged box' }])
    assert.equal(t.overrideApprovedById, manager.id)
    const ev = await db.orderEvent.findFirst({ where: { orderId: order.id } })
    assert.match(ev.message, /Price changed: .* 20\.00 → 15\.00 \(Damaged box\), approved by manager test/)
  })
  it('staff who may approve change a price themselves', async () => {
    // The same cashier with a manager's role (pos.approve): their own approval.
    const { order } = await sale({ price: 1500, reason: 'Price match' }, {}, { canApprove: true }, { ...cashier, role: 'MANAGER' })
    assert.equal(JSON.parse(order.tendersJson).overrideApprovedById, cashier.id)
  })
  it('only lower, only with a reason, only for staff who may give discounts', async () => {
    await assert.rejects(sale({ price: 2500, reason: 'x yz' }, { expectedTotal: 2500 }), /must be lower than 20\.00/)
    await assert.rejects(sale({ price: 1500, reason: '' }), /say why/)
    await assert.rejects(sale({ price: 1500, reason: 'Damaged box' }, {}, { canDiscount: false }), (e: any) => e.code === 'OVERRIDE_NOT_ALLOWED')
  })
  it('the same price as the product is not a change, and needs nothing', async () => {
    const { order } = await sale({ price: 2000, reason: '' }, { expectedTotal: 2000, tenders: [{ method: 'CASH', amount: 2000 }] })
    assert.equal(JSON.parse(order.tendersJson).overrides, undefined)
  })
})
