import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Record timelines and the notifications center on a real PostgreSQL (docs/admin-record-timeline-2026-12.md,
// docs/admin-notifications-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `TL${Date.now()}`
let db: any, tl: typeof import('@/lib/record-timeline'), nt: typeof import('@/lib/admin-notifications')
let staffA: string, staffB: string, customer: string, orderId: string
const userIds: string[] = []

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  tl = await import('@/lib/record-timeline'); nt = await import('@/lib/admin-notifications')
  const mk = async (name: string, role: string) => { const id = (await db.user.create({ data: { email: `${stamp.toLowerCase()}-${name}@example.com`, name: `${name} ${stamp}`, role, passwordHash: 'x' } })).id; userIds.push(id); return id }
  staffA = await mk('alice', 'ADMIN'); staffB = await mk('bob', 'ADMIN'); customer = await mk('carla', 'CUSTOMER')
})

after(async () => {
  if (orderId) await db.order.deleteMany({ where: { id: orderId } })
  await db.auditLog.deleteMany({ where: { metadataJson: { contains: stamp } } })
  // Approval requests are never deleted (a database rule): this test's one is cancelled instead.
  await db.approvalRequest.updateMany({ where: { summary: { contains: stamp }, status: 'PENDING' }, data: { status: 'CANCELLED' } })
  await db.emailLog.deleteMany({ where: { subject: { contains: stamp } } })
  // The approval names alice, so her account stays; the others go.
  const keep = (await db.approvalRequest.findMany({ where: { summary: { contains: stamp } }, select: { requestedById: true } })).map((a: { requestedById: string }) => a.requestedById)
  const drop = userIds.filter(id => !keep.includes(id))
  if (drop.length) await db.user.deleteMany({ where: { id: { in: drop } } })
})

describe('record timeline', () => {
  it('order: a status change shows once, with who made it; notes, payments and emails are there too', async () => {
    const at = new Date('2026-12-01T10:00:00Z')
    const o = await db.order.create({ data: { orderNumber: `${stamp}-1`, userId: customer, email: `${stamp.toLowerCase()}-carla@example.com`, subtotal: 5000, grandTotal: 5000, currency: 'USD', status: 'CONFIRMED', shippingAddressJson: '{}', createdAt: at } })
    orderId = o.id
    await db.orderEvent.create({ data: { orderId, status: 'PENDING', message: 'Order placed', createdAt: at } })
    await db.orderEvent.create({ data: { orderId, status: 'CONFIRMED', message: 'Order confirmed', createdAt: new Date(at.getTime() + 60_000) } })
    await db.auditLog.create({ data: { actorId: staffA, action: 'order.updated', entity: 'Order', entityId: orderId, metadataJson: JSON.stringify({ from: 'PENDING', to: 'CONFIRMED', statusChanged: true, stamp }), createdAt: new Date(at.getTime() + 61_000) } })
    await db.auditLog.create({ data: { actorId: staffB, action: 'order.updated', entity: 'Order', entityId: orderId, metadataJson: JSON.stringify({ detailsEdited: ['phone'], stamp }), createdAt: new Date(at.getTime() + 120_000) } })
    await db.orderNote.create({ data: { orderId, userId: staffB, body: 'Call before delivery', createdAt: new Date(at.getTime() + 180_000) } })
    await db.paymentTransaction.create({ data: { orderId, provider: 'manual', status: 'paid', amount: 5000, currency: 'USD', createdAt: new Date(at.getTime() + 240_000) } })
    await db.emailLog.create({ data: { to: `${stamp.toLowerCase()}-carla@example.com`, subject: `Your order #${stamp}-1 is confirmed`, status: 'sent', createdAt: new Date(at.getTime() + 62_000) } })
    const entries = (await tl.orderTimeline(orderId))!
    const confirmed = entries.filter(e => e.kind === 'status' && /confirmed/i.test(e.title))
    assert.equal(confirmed.length, 1, 'the change is shown once')
    assert.equal(confirmed[0].who, `alice ${stamp}`)
    assert.ok(entries.some(e => e.title === 'Order details edited' && e.detail === 'phone' && e.who === `bob ${stamp}`))
    assert.ok(entries.some(e => e.kind === 'note' && e.detail === 'Call before delivery' && e.who === `bob ${stamp}`))
    assert.ok(entries.some(e => e.kind === 'payment' && /50\.00/.test(e.title)))
    assert.ok(entries.some(e => e.kind === 'email' && e.title.includes(`#${stamp}-1`)))
    assert.deepEqual(entries.map(e => e.at), entries.map(e => e.at).sort().reverse(), 'newest first')
    assert.equal(await tl.orderTimeline('no-such-order'), null)
  })

  it('customer: orders, invoices on account and edits by staff', async () => {
    await db.auditLog.create({ data: { actorId: staffA, action: 'receivables.invoice_created', entity: 'CustomerInvoice', entityId: `inv-${stamp}`, metadataJson: JSON.stringify({ number: 'INV-9', userId: customer, total: 2500, currency: 'USD', stamp }) } })
    await db.auditLog.create({ data: { actorId: staffB, action: 'customer_tag.added', entity: 'User', entityId: customer, metadataJson: JSON.stringify({ tag: 'VIP', stamp }) } })
    const entries = (await tl.customerTimeline(customer))!
    assert.ok(entries.some(e => e.kind === 'order' && e.href === `/admin/orders/${orderId}`))
    assert.ok(entries.some(e => e.title === 'Invoice INV-9 issued' && e.who === `alice ${stamp}`))
    assert.ok(entries.some(e => e.title === 'Tagged "VIP"' && e.who === `bob ${stamp}`))
    assert.ok(entries.some(e => e.title === 'Account created'))
    assert.equal(await tl.customerTimeline(staffA), null, 'staff accounts are not customers')
  })

  it('supplier: bills and payments by name, exactly', async () => {
    const name = `Acme "Supplies" ${stamp}`
    await db.auditLog.create({ data: { actorId: staffA, action: 'payables.bill_created', entity: 'SupplierBill', entityId: `b-${stamp}`, metadataJson: JSON.stringify({ number: 'B-1', supplier: name, total: 1000, currency: 'USD', stamp }) } })
    await db.auditLog.create({ data: { actorId: staffA, action: 'payables.bill_created', entity: 'SupplierBill', entityId: `b2-${stamp}`, metadataJson: JSON.stringify({ number: 'B-2', supplier: `${name} Ltd`, total: 1000, currency: 'USD', stamp }) } })
    const entries = await tl.supplierTimeline(name)
    assert.deepEqual(entries.map(e => e.title), ['Bill B-1 recorded'])
  })
})

describe('notifications center', () => {
  it('an approval waits for someone else, never for the person who asked', async () => {
    const can = () => true
    const count = async (me: string) => (await nt.loadNotices(can, me)).find(n => n.key === 'approvals.pending')?.count ?? 0
    const [a0, b0] = [await count(staffA), await count(staffB)]
    await db.approvalRequest.create({ data: { kind: 'refund', entityId: orderId, amount: 100, summary: `Refund ${stamp}`, requestedById: staffA } })
    assert.equal(await count(staffA), a0)
    assert.equal(await count(staffB), b0 + 1)
  })

  it('new orders to confirm: new until read, new again when a newer one comes', async () => {
    const can = (p: string) => p === 'orders.view'
    const pending = await db.order.create({ data: { orderNumber: `${stamp}-2`, email: '', subtotal: 100, grandTotal: 100, currency: 'USD', status: 'PENDING', shippingAddressJson: '{}' } })
    try {
      const first = (await nt.loadNotices(can, staffB)).find(n => n.key === 'orders.pending')!
      assert.ok(first && first.count >= 1 && first.href === '/admin/orders?view=action')
      const seen = nt.markSeen({}, ['orders.pending'], new Date(Date.parse(first.at) + 1000))
      assert.equal(nt.isUnread(first, seen), false)
      const newer = await db.order.create({ data: { orderNumber: `${stamp}-3`, email: '', subtotal: 100, grandTotal: 100, currency: 'USD', status: 'PENDING', shippingAddressJson: '{}', createdAt: new Date(Date.parse(first.at) + 5000) } })
      try {
        const again = (await nt.loadNotices(can, staffB)).find(n => n.key === 'orders.pending')!
        assert.equal(nt.isUnread(again, seen), true)
      } finally { await db.order.deleteMany({ where: { id: newer.id } }) }
    } finally { await db.order.deleteMany({ where: { id: pending.id } }) }
  })
})
