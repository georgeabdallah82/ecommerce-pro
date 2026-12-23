import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Stock can never be oversold (lib/inventory.ts reserveStock / takeFreeUnits, docs/remediation-2026-12.md), on a
// real PostgreSQL with real concurrent transactions:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (INV-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `INV-${Date.now()}`
let db: any, inv: typeof import('@/lib/inventory')
const products: string[] = []
const locations: string[] = []
let n = 0

async function makeProduct(stock: number, extra: Record<string, unknown> = {}) {
  const p = await db.product.create({ data: { name: `${stamp} item ${++n}`, slug: `${stamp.toLowerCase()}-${n}`, sku: `${stamp}-${n}`, basePrice: 1000, status: 'ACTIVE', ...extra, inventory: { create: { quantity: stock } } }, include: { inventory: true } })
  products.push(p.id)
  return p
}
const load = (id: string) => db.product.findUnique({ where: { id }, include: { inventory: true } })
const row = async (id: string) => (await db.inventoryItem.findFirst({ where: { productId: id } }))
const reserve = (product: any, qty: number, ref: string) => db.$transaction((tx: any) => inv.reserveStock(tx, product, null, qty, ref), { requireTransaction: true })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  inv = await import('@/lib/inventory')
})

after(async () => {
  const items = (await db.inventoryItem.findMany({ where: { productId: { in: products } }, select: { id: true } })).map((r: any) => r.id)
  await db.inventoryMovement.deleteMany({ where: { inventoryId: { in: items } } })
  await db.inventoryItem.deleteMany({ where: { productId: { in: products } } })
  await db.product.deleteMany({ where: { id: { in: products } } })
  await db.storeLocation.deleteMany({ where: { id: { in: locations } } })
  await db.$disconnect?.()
})

describe('stock is never oversold', () => {
  it('25 shoppers at once for 5 units: exactly 5 get one, the rest are told it is gone', async () => {
    const p = await makeProduct(5)
    const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => reserve(p, 1, `${stamp}-race-${i}`)))
    const ok = results.filter(r => r.status === 'fulfilled').length
    const refused = results.filter(r => r.status === 'rejected')
    assert.equal(ok, 5, `${ok} reservations succeeded`)
    assert.ok(refused.every(r => /Not enough stock|try again/i.test(String((r as PromiseRejectedResult).reason?.message))), refused.map(r => String((r as PromiseRejectedResult).reason?.message)).join(' | '))
    const r = await row(p.id)
    assert.equal(r.reserved, 5); assert.equal(r.quantity, 5)
    const moved = await db.inventoryMovement.aggregate({ _sum: { quantity: true }, where: { inventoryId: r.id, type: 'SALE_RESERVATION' } })
    assert.equal(moved._sum.quantity, 5, 'one reservation record per unit given')
  })

  it('a product read before staff lowered the stock cannot reserve the units that are gone', async () => {
    const p = await makeProduct(10)
    const stale = await load(p.id) // a checkout reads the product: 10 in stock
    await db.inventoryItem.updateMany({ where: { productId: p.id }, data: { quantity: 2 } }) // staff count 2 on the shelf
    await assert.rejects(reserve(stale, 5, `${stamp}-stale-5`), /Not enough stock/)
    assert.equal((await row(p.id)).reserved, 0, 'nothing reserved')
    await reserve(stale, 2, `${stamp}-stale-2`) // what is really there can still be sold
    assert.equal((await row(p.id)).reserved, 2)
    await assert.rejects(reserve(stale, 1, `${stamp}-stale-1`), /Not enough stock/)
  })

  it('a stock count lowered at the same moment as checkouts never leaves more reserved than on the shelf', async () => {
    for (let round = 0; round < 5; round++) {
      const p = await makeProduct(6)
      const stale = await load(p.id)
      const lower = (async () => { const r = await row(p.id); await db.$transaction(async (tx: any) => { const cur = await tx.inventoryItem.findUnique({ where: { id: r.id } }); await tx.inventoryItem.updateMany({ where: { id: r.id, quantity: cur.quantity, reserved: { lte: 3 } }, data: { quantity: 3 } }) }) })()
      await Promise.allSettled([lower, ...Array.from({ length: 6 }, (_, i) => reserve(stale, 1, `${stamp}-mix-${round}-${i}`))])
      const r = await row(p.id)
      assert.ok(r.reserved <= r.quantity, `round ${round}: reserved ${r.reserved} > quantity ${r.quantity}`)
    }
  })

  it('a pre-order sells at zero stock even if "continue selling" is off', async () => {
    const p = await makeProduct(0, { preorder: true, continueSellingWhenOutOfStock: false })
    const got = await reserve(await load(p.id), 3, `${stamp}-pre`)
    assert.deepEqual(got, [])
    assert.equal((await row(p.id)).reserved, 0)
    assert.equal(inv.sellsWithoutStock({ trackInventory: true, continueSellingWhenOutOfStock: false, preorder: true }), true)
    assert.equal(inv.sellsWithoutStock({ trackInventory: true, continueSellingWhenOutOfStock: false, preorder: false }), false)
  })

  it('a transfer out cannot take units a checkout reserved at the same time', async () => {
    const p = await makeProduct(5)
    const r = await row(p.id)
    const fresh = await load(p.id)
    const [res, moved] = await Promise.allSettled([
      reserve(fresh, 4, `${stamp}-tr-sale`),
      db.$transaction((tx: any) => inv.takeFreeUnits(tx, r.id, 4, 'quantity'), { requireTransaction: true }),
    ])
    const after = await row(p.id)
    assert.ok(after.reserved <= after.quantity, `reserved ${after.reserved} > quantity ${after.quantity}`)
    const sold = res.status === 'fulfilled', shipped = moved.status === 'fulfilled' && moved.value === true
    assert.ok(!(sold && shipped), 'both took the same 4 of 5 units')
  })

  it('a stock count set by an edit or an import never goes below what is reserved, even at the same moment', async () => {
    const p = await makeProduct(6)
    const r = await row(p.id)
    await reserve(await load(p.id), 4, `${stamp}-set-4`)
    assert.equal(await db.$transaction((tx: any) => inv.setShelfQuantity(tx, r.id, 2)), 4, 'kept at the 4 reserved')
    assert.equal((await row(p.id)).quantity, 4)
    assert.equal(await db.$transaction((tx: any) => inv.setShelfQuantity(tx, r.id, 9)), 9)
    for (let round = 0; round < 5; round++) {
      const q = await makeProduct(5)
      const qr = await row(q.id)
      const stale = await load(q.id)
      await Promise.allSettled([db.$transaction((tx: any) => inv.setShelfQuantity(tx, qr.id, 1)), ...Array.from({ length: 4 }, (_, i) => reserve(stale, 1, `${stamp}-setrace-${round}-${i}`))])
      const now = await row(q.id)
      assert.ok(now.reserved <= now.quantity, `round ${round}: reserved ${now.reserved} > quantity ${now.quantity}`)
    }
  })
})
