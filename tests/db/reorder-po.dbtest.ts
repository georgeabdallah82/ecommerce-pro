import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// What to reorder -> draft purchase orders on a real PostgreSQL (docs/reorder-purchase-orders-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RPO${Date.now()}`
let db: any, rpo: typeof import('@/lib/reorder-po')
let actor: { id: string }
let n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status } } }
const product = async (vendor: string | null, costPrice: number | null) => db.product.create({ data: { name: `${stamp} item ${++n}`, slug: `${stamp.toLowerCase()}-${n}`, sku: `${stamp}-${n}`, basePrice: 1000, status: 'ACTIVE', vendor, costPrice } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  rpo = await import('@/lib/reorder-po')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Reorder test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('draft purchase orders from What to reorder', () => {
  it('one draft per supplier at the last cost received; the product cost when never bought; nothing ordered or received', async () => {
    const acme = `Acme ${stamp}`, beta = `Beta ${stamp}`
    const a = await product(acme, 500), b = await product(acme, 300), c = await product(beta, null)
    // a was bought twice: the newer receipt's cost wins. An unreceived order doesn't count.
    await db.purchaseOrder.create({ data: { number: `${stamp}-OLD`, supplierName: acme, status: 'RECEIVED', receivedAt: new Date('2026-01-01T00:00:00Z'), items: { create: [{ productId: a.id, quantityOrdered: 5, quantityReceived: 5, unitCost: 400, totalCost: 2000 }] } } })
    await db.purchaseOrder.create({ data: { number: `${stamp}-NEW`, supplierName: acme, status: 'RECEIVED', receivedAt: new Date('2026-06-01T00:00:00Z'), items: { create: [{ productId: a.id, quantityOrdered: 5, quantityReceived: 5, unitCost: 450, totalCost: 2250 }] } } })
    await db.purchaseOrder.create({ data: { number: `${stamp}-OPEN`, supplierName: acme, status: 'ORDERED', items: { create: [{ productId: b.id, quantityOrdered: 5, quantityReceived: 0, unitCost: 999, totalCost: 4995 }] } } })
    const made = await rpo.createReorderDrafts(actor, { lines: [
      { productId: a.id, variantId: null, quantity: 10 }, { productId: b.id, variantId: null, quantity: 4 }, { productId: a.id, variantId: null, quantity: 2 },
      { productId: c.id, variantId: null, quantity: 3 }, { productId: b.id, variantId: null, quantity: 0 },
    ] })
    assert.deepEqual(made.map(m => [m.supplier, m.items, m.totalCost, m.missingCosts]), [[acme, 2, 12 * 450 + 4 * 300, 0], [beta, 1, 0, 1]])
    const po = await db.purchaseOrder.findUnique({ where: { id: made[0].id }, include: { items: true } })
    assert.equal(po.status, 'DRAFT')
    assert.deepEqual(po.items.map((i: any) => [i.productId, i.quantityOrdered, i.quantityReceived, i.unitCost]).sort(), [[a.id, 12, 0, 450], [b.id, 4, 0, 300]].sort())
    assert.match((await db.purchaseOrder.findUnique({ where: { id: made[1].id } })).notes, /1 item has no cost yet/)
    assert.equal(await db.auditLog.count({ where: { entityId: { in: made.map(m => m.id) }, action: 'purchase_order.created' } }), 2)
  })

  it('one supplier only; refuses empty lists, unknown products and options of another product', async () => {
    const acme = `Solo ${stamp}`
    const a = await product(acme, 200), other = await product(`Other ${stamp}`, 100)
    const one = await rpo.createReorderDrafts(actor, { lines: [{ productId: a.id, variantId: null, quantity: 1 }, { productId: other.id, variantId: null, quantity: 1 }], supplier: acme.toUpperCase() })
    assert.deepEqual(one.map(m => m.supplier), [acme])
    assert.match((await refusal(rpo.createReorderDrafts(actor, { lines: [{ productId: a.id, variantId: null, quantity: 0 }] })))!.message, /Choose at least one/)
    assert.match((await refusal(rpo.createReorderDrafts(actor, { lines: [{ productId: 'nope', variantId: null, quantity: 1 }] })))!.message, /no longer exists/)
    assert.match((await refusal(rpo.createReorderDrafts(actor, { lines: [{ productId: a.id, variantId: 'nope', quantity: 1 }] })))!.message, /option on the list no longer exists/)
    assert.match((await refusal(rpo.createReorderDrafts(actor, { lines: [{ productId: a.id, variantId: null, quantity: 1.5 }] })))!.message, /whole number/)
  })
})
