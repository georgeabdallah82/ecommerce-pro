import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Approvals and staff time (lib/approvals.ts, lib/staff-time.ts, docs/erp-approvals-staff-time-2026-12.md), on a real
// PostgreSQL. Rules are global and other test files run at the same time, so these tests switch rules on with limits
// no other test reaches (9,000,000.00, a 99% price cut) and switch them off again at the end.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/approvals-staff-time.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `APPR${Date.now().toString(36)}`
const BIG = 900_000_000, OVER = 950_000_000
let db: any, approvals: typeof import('@/lib/approvals'), pay: typeof import('@/lib/payables-server'), time: typeof import('@/lib/staff-time')
let clerk = { id: '' }, boss = { id: '' }, orderId = ''
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code, status: e?.status } } }
const rule = (kind: string, threshold: number, enabled: boolean) => db.approvalRule.update({ where: { kind }, data: { threshold, enabled } })
const refundInsert = (tx: any) => tx.paymentTransaction.create({ data: { orderId, provider: 'manual', status: 'refunded', amount: OVER, currency: 'USD' } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  approvals = await import('@/lib/approvals'); pay = await import('@/lib/payables-server'); time = await import('@/lib/staff-time')
  const user = (role: string, tag: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name: `${tag} ${stamp}`, role, passwordHash: 'x', totpEnabledAt: new Date() } })
  clerk = { id: (await user('SUPPORT', 'clerk')).id }
  boss = { id: (await user('MANAGER', 'boss')).id }
  orderId = (await db.order.create({ data: { orderNumber: `${stamp}1`, email: `${stamp.toLowerCase()}@example.com`, subtotal: 1000, grandTotal: 1000, currency: 'USD', status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: 'CARD', shippingAddressJson: '{}' } })).id
  await rule('refund', BIG, true)
})
after(async () => {
  for (const kind of ['refund', 'supplier_payment', 'purchase_order', 'price_cut']) await rule(kind, 0, false)
})

describe('refunds above the limit', () => {
  it('without approval: the gate files one request and stops; the database refuses a write that skips the gate', async () => {
    const r1 = await refusal(db.$transaction(async (tx: any) => { await approvals.approvalGate(tx, clerk, { kind: 'refund', entityId: orderId, amount: OVER, summary: 'Big refund' }); await refundInsert(tx) }))
    assert.equal(r1?.code, 'APPROVAL_REQUIRED')
    await refusal(db.$transaction(async (tx: any) => { await approvals.approvalGate(tx, clerk, { kind: 'refund', entityId: orderId, amount: OVER, summary: 'Big refund' }); await refundInsert(tx) }))
    assert.equal(await db.approvalRequest.count({ where: { entityId: orderId, status: 'PENDING' } }), 1, 'asking twice files one request')
    const skipped = await refusal(db.$transaction((tx: any) => refundInsert(tx)))
    assert.match(skipped!.message, /Needs approval: a refund this large/)
    assert.equal(await db.paymentTransaction.count({ where: { orderId, amount: OVER } }), 0)
  })

  it('nobody approves their own; once approved it goes through once, and the approval is used up', async () => {
    const req = await db.approvalRequest.findFirst({ where: { entityId: orderId, status: 'PENDING' } })
    assert.equal((await refusal(approvals.decide(clerk, req.id, true, null)))?.status, 403)
    assert.match((await refusal(db.approvalRequest.update({ where: { id: req.id }, data: { status: 'APPROVED', decidedById: clerk.id, decidedAt: new Date() } })))!.message, /ApprovalRequest_not_own|check constraint/)
    await approvals.decide(boss, req.id, true, 'OK, damaged parcel')
    assert.ok(await db.notification.findFirst({ where: { userId: clerk.id, title: { startsWith: 'Approved' } } }))
    await db.$transaction(async (tx: any) => { await approvals.approvalGate(tx, clerk, { kind: 'refund', entityId: orderId, amount: OVER, summary: 'Big refund' }); await refundInsert(tx) })
    assert.equal((await db.approvalRequest.findUnique({ where: { id: req.id } })).status, 'USED')
    const again = await refusal(db.$transaction(async (tx: any) => { await approvals.approvalGate(tx, clerk, { kind: 'refund', entityId: orderId, amount: OVER, summary: 'Big refund' }); await refundInsert(tx) }))
    assert.equal(again?.code, 'APPROVAL_REQUIRED', 'one approval, one refund')
  })

  it('an approval older than 7 days, or for another order, does not count; till refunds keep their PIN and skip this', async () => {
    const old = await db.approvalRequest.create({ data: { kind: 'refund', entityId: orderId, amount: OVER, summary: 'Old', requestedById: clerk.id } })
    await db.approvalRequest.update({ where: { id: old.id }, data: { status: 'APPROVED', decidedById: boss.id, decidedAt: new Date(Date.now() - 8 * 86_400_000) } })
    const stale = await refusal(db.$transaction(async (tx: any) => { await tx.$executeRawUnsafe(`SELECT set_config('app.approval_id', '${old.id}', true)`); await refundInsert(tx) }))
    assert.match(stale!.message, /Needs approval/)
    await db.$transaction((tx: any) => tx.paymentTransaction.create({ data: { orderId, provider: 'pos', status: 'refunded', amount: OVER, currency: 'USD' } }))
  })

  it('a decided request cannot be changed back, edited or deleted', async () => {
    const used = await db.approvalRequest.findFirst({ where: { entityId: orderId, status: 'USED' } })
    assert.match((await refusal(db.approvalRequest.update({ where: { id: used.id }, data: { status: 'APPROVED' } })))!.message, /cannot go from USED to APPROVED/)
    assert.match((await refusal(db.$executeRawUnsafe(`UPDATE "ApprovalRequest" SET amount = 1 WHERE id = '${used.id}'`)))!.message, /cannot be changed/)
    assert.match((await refusal(db.$executeRawUnsafe(`DELETE FROM "ApprovalRequest" WHERE id = '${used.id}'`)))!.message, /never deleted/)
  })
})

describe('supplier payments, purchase orders and price cuts', () => {
  it('a large supplier payment waits for approval, then goes through', async () => {
    await rule('supplier_payment', BIG, true)
    const name = `${stamp} Supplies`
    const r = await refusal(pay.recordPayment(clerk, { supplierName: name, amount: OVER, method: 'BANK_TRANSFER', payAhead: true }))
    assert.equal(r?.code, 'APPROVAL_REQUIRED')
    const req = await db.approvalRequest.findFirst({ where: { kind: 'supplier_payment', entityId: name.toLowerCase(), status: 'PENDING' } })
    await approvals.decide(boss, req.id, true, null)
    const p = await pay.recordPayment(clerk, { supplierName: name, amount: OVER, method: 'BANK_TRANSFER', payAhead: true })
    assert.equal(p.amount, OVER)
  })

  it('a large purchase order cannot be confirmed (or created confirmed) without approval', async () => {
    await rule('purchase_order', BIG, true)
    const po = await db.purchaseOrder.create({ data: { number: `PO-${stamp}`, totalCost: OVER, currency: 'USD' } })
    assert.match((await refusal(db.purchaseOrder.update({ where: { id: po.id }, data: { status: 'ORDERED' } })))!.message, /Needs approval/)
    assert.match((await refusal(db.purchaseOrder.create({ data: { number: `PO2-${stamp}`, totalCost: OVER, currency: 'USD', status: 'ORDERED' } })))!.message, /save it as a draft/)
    const req = await db.approvalRequest.create({ data: { kind: 'purchase_order', entityId: po.id, amount: OVER, summary: 'PO', requestedById: clerk.id } })
    await approvals.decide(boss, req.id, true, null)
    await db.$transaction(async (tx: any) => {
      await approvals.approvalGate(tx, clerk, { kind: 'purchase_order', entityId: po.id, amount: OVER, summary: 'PO' })
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'ORDERED' } })
    })
    assert.equal((await db.purchaseOrder.findUnique({ where: { id: po.id } })).status, 'ORDERED')
  })

  it('a 99% price cut needs approval for exactly that price; smaller changes and raises do not', async () => {
    await rule('price_cut', 99, true)
    const product = await db.product.create({ data: { name: `${stamp} lamp`, slug: `${stamp.toLowerCase()}-lamp`, sku: `${stamp}-L`, basePrice: 100000, status: 'ACTIVE' } })
    assert.match((await refusal(db.product.update({ where: { id: product.id }, data: { basePrice: 500 } })))!.message, /Needs approval: a price cut this large/)
    await db.product.update({ where: { id: product.id }, data: { basePrice: 2000 } })
    await db.product.update({ where: { id: product.id }, data: { basePrice: 100000 } })
    const r = await refusal(db.$transaction((tx: any) => approvals.approvalGateMany(tx, clerk, [{ kind: 'price_cut', entityId: product.id, amount: 500, oldPrice: 100000, summary: 'Lamp to 5.00' }])))
    assert.equal(r?.code, 'APPROVAL_REQUIRED')
    const req = await db.approvalRequest.findFirst({ where: { kind: 'price_cut', entityId: product.id, status: 'PENDING' } })
    await approvals.decide(boss, req.id, true, 'Clearance')
    assert.match((await refusal(db.$transaction(async (tx: any) => { await approvals.nameApproval(tx, req.id); await tx.product.update({ where: { id: product.id }, data: { basePrice: 400 } }) })))!.message, /Needs approval/, 'approved for 5.00, not 4.00')
    await db.$transaction(async (tx: any) => {
      const ids = await approvals.approvalGateMany(tx, clerk, [{ kind: 'price_cut', entityId: product.id, amount: 500, oldPrice: 100000, summary: 'Lamp to 5.00' }])
      await approvals.nameApproval(tx, ids.get(product.id))
      await tx.product.update({ where: { id: product.id }, data: { basePrice: 500 } })
    })
    assert.equal((await db.product.findUnique({ where: { id: product.id } })).basePrice, 500)
  })
})

describe('staff time', () => {
  it('clock in once (a second is refused, even at the same moment), clock out; a manager corrects others, not their own', async () => {
    const results = await Promise.all([1, 2, 3].map(() => time.clockIn(clerk).then(() => 'ok', e => e.status)))
    assert.deepEqual(results.sort(), [409, 409, 'ok'].sort())
    const out = await time.clockOut(clerk)
    assert.ok(out.clockOut && out.clockOut > out.clockIn)
    assert.equal((await refusal(time.clockOut(clerk)))?.status, 409)
    const start = new Date(Date.now() - 3 * 3600_000).toISOString(), end = new Date(Date.now() - 3600_000).toISOString()
    const fixed = await time.correctStint(boss, out.id, { clockIn: start, clockOut: end, note: 'Forgot to clock out' })
    assert.equal(fixed.editedById, boss.id)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'staff_time.corrected', entityId: out.id } }))
    await time.clockIn(boss)
    const mine = await db.timeEntry.findFirst({ where: { userId: boss.id, clockOut: null } })
    assert.equal((await refusal(time.correctStint(boss, mine.id, { clockIn: start, clockOut: end, note: 'Mine' })))?.status, 403)
    assert.match((await refusal(time.correctStint(boss, out.id, { clockIn: end, clockOut: start, note: 'Backwards' })))!.message, /after the clock-in/)
    await time.clockOut(boss)
    const report = await time.staffReport(new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000), clerk.id)
    assert.equal(report.people[0].minutes, 120)
  })
})
