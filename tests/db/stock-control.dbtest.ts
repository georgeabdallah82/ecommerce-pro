import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Stock takes, batches and expiry (lib/stock-control-server.ts, docs/erp-stock-control-2026-12.md), on a real
// PostgreSQL: one open take per location, counts kept against what the system showed then (so sales while counting
// don't count as missing), posting all at once at average cost, refusals, the database's rules, batches worked out from
// the stock on hand, writing off expired stock, and the books.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/stock-control.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `SC${Date.now().toString(36)}`
let db: any, sc: typeof import('@/lib/stock-control-server'), sync: typeof import('@/lib/accounting-sync')
let actor = { id: '' }, locationId = '', n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
// A product with stock in this test's own location, at a cost.
const item = async (quantity: number, costPrice: number | null = 250, reserved = 0) => {
  n++
  const p = await db.product.create({ data: { name: `${stamp} item ${n}`, slug: `${stamp.toLowerCase()}-${n}`, sku: `${stamp}-${n}`, basePrice: 1000, costPrice, status: 'ACTIVE' } })
  return (await db.inventoryItem.create({ data: { productId: p.id, locationId, quantity, reserved } })).id as string
}
const qty = async (id: string) => (await db.inventoryItem.findUnique({ where: { id } })).quantity as number
const net = async (documentKey: string) => Object.fromEntries((await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" = $1 GROUP BY 1`, documentKey)).map((r: any) => [r.k, r.net]))

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  sc = await import('@/lib/stock-control-server'); sync = await import('@/lib/accounting-sync')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Stock test', role: 'ADMIN', passwordHash: 'x' } })).id }
  locationId = (await db.storeLocation.create({ data: { name: `${stamp} store`, handle: stamp.toLowerCase() } })).id
})

describe('stock takes', () => {
  let takeId = ''
  it('one open stock take per location; it gets a number', async () => {
    const [a, b] = await Promise.all([sc.startTake(actor, { locationId }), sc.startTake(actor, { locationId })].map(p => p.then(t => ({ t }), e => ({ e }))))
    const ok = [a, b].filter((r: any) => r.t), bad = [a, b].filter((r: any) => r.e) as any[]
    assert.equal(ok.length, 1)
    assert.equal(bad[0].e.code, 'TAKE_OPEN')
    takeId = (ok[0] as any).t.id
    assert.match((ok[0] as any).t.number, /^ST-\d{5}$/)
  })

  it('a sale while counting is not counted as missing; posting applies only the difference found', async () => {
    const shelf = await item(10)      // 3 missing
    const busy = await item(20)       // counted 20, then 5 sold before posting: nothing missing
    const extra = await item(4, 100)  // 2 found
    await sc.countItem(actor, { takeId, inventoryId: shelf, counted: 7 })
    await sc.countItem(actor, { takeId, inventoryId: busy, counted: 20 })
    await sc.countItem(actor, { takeId, inventoryId: extra, counted: 6 })
    await db.inventoryItem.update({ where: { id: busy }, data: { quantity: 15 } }) // sold meanwhile
    const before = await sc.takeDetail(takeId)
    assert.deepEqual([before.totals.loss, before.totals.gain, before.totals.changed], [750, 200, 2])
    const r = await sc.postTake(actor, takeId)
    assert.deepEqual([await qty(shelf), await qty(busy), await qty(extra)], [7, 15, 6])
    assert.deepEqual([r.take.status, r.take.valueLoss, r.take.valueGain], ['POSTED', 750, 200])
    const moves = await db.inventoryMovement.findMany({ where: { referenceId: `stocktake:${takeId}` } })
    assert.deepEqual(moves.map((m: any) => [m.quantity, m.unitCost]).sort(), [[-3, 250], [2, 100]].sort())
    assert.ok(await db.auditLog.findFirst({ where: { entityId: takeId, action: 'stock_take.posted' } }))
  })

  it('the books take the stock take as one entry: Stock down by the net, Stock adjustments up', async () => {
    await sync.syncBooks({ actorId: actor.id })
    assert.deepEqual(await net(`stocktake:${takeId}`), { stock: -550, stock_adjustments: 550 })
  })

  it('a posted stock take, its lines and itself, never change; it is never deleted', async () => {
    assert.equal((await refusal(sc.postTake(actor, takeId)))?.status, 409)
    assert.match((await refusal(db.stockTake.update({ where: { id: takeId }, data: { note: 'x' } })))!.message, /is posted and cannot change/)
    const line = await db.stockTakeLine.findFirst({ where: { takeId } })
    assert.match((await refusal(db.stockTakeLine.update({ where: { id: line.id }, data: { counted: 1 } })))!.message, /is posted and cannot change/)
    assert.match((await refusal(db.stockTake.delete({ where: { id: takeId } })))!.message, /never deleted/)
  })

  it('refuses counting an item from another location, and posting below what is reserved', async () => {
    const t = await sc.startTake(actor, { locationId })
    const elsewhere = (await db.inventoryItem.create({ data: { productId: (await db.inventoryItem.findUnique({ where: { id: await item(1) } })).productId, locationId: null, quantity: 1 } })).id
    assert.match((await refusal(sc.countItem(actor, { takeId: t.id, inventoryId: elsewhere, counted: 1 })))!.message, /another location/)
    const held = await item(5, 250, 4)
    await sc.countItem(actor, { takeId: t.id, inventoryId: held, counted: 2 })
    assert.equal((await refusal(sc.postTake(actor, t.id)))?.code, 'TAKE_PROBLEM')
    assert.equal(await qty(held), 5)
    await sc.cancelTake(actor, t.id)
    assert.equal((await db.stockTake.findUnique({ where: { id: t.id } })).status, 'CANCELLED')
  })
})

describe('batches and expiry', () => {
  it('what is left of each lot comes from the stock on hand, latest-expiring kept', async () => {
    const inv = await item(12, 300)
    await sc.recordBatch(actor, { inventoryId: inv, lot: `${stamp}-OLD`, expiresOn: '2026-01-31', receivedQty: 10, receivedOn: '2025-12-01' })
    await sc.recordBatch(actor, { inventoryId: inv, lot: `${stamp}-NEW`, expiresOn: '2027-06-30', receivedQty: 8, receivedOn: '2026-11-01' })
    const { rows } = await sc.loadBatches(new Date('2026-12-24T12:00:00Z'))
    const mine = rows.filter(r => r.lot.startsWith(stamp))
    assert.deepEqual(mine.map(r => [r.lot.slice(-3), r.remaining, r.bucket]).sort(), [['NEW', 8, 'later'], ['OLD', 4, 'expired']])
    assert.equal(mine.find(r => r.lot.endsWith('OLD'))!.value, 1200)
  })

  it('writing off the expired lot takes exactly what is left of it, at cost into the books, and closes it', async () => {
    const b = await db.stockBatch.findFirst({ where: { lot: `${stamp}-OLD` } })
    const r = await sc.writeOffBatch(actor, { id: b.id, reason: 'Expired' })
    assert.equal(r.units, 4)
    assert.equal(await qty(b.inventoryId), 8)
    const move = await db.inventoryMovement.findFirst({ where: { referenceId: `batch:${b.id}` } })
    assert.deepEqual([move.type, move.quantity, move.unitCost], ['DAMAGE', -4, 300])
    await sync.syncBooks({ actorId: actor.id })
    assert.deepEqual(await net(`invmove:${move.id}`), { stock: -1200, stock_adjustments: 1200 })
    assert.match((await refusal(db.stockBatch.update({ where: { id: b.id }, data: { note: 'x' } })))!.message, /closed and cannot change/)
    assert.equal((await refusal(sc.writeOffBatch(actor, { id: b.id, reason: 'Again' })))?.status, 409)
    // The newer lot still holds the rest.
    const { rows } = await sc.loadBatches()
    assert.equal(rows.find(x => x.lot === `${stamp}-NEW`)!.remaining, 8)
  })

  it('what is reserved for orders cannot be written off; a batch recorded by mistake is deleted without touching stock', async () => {
    const inv = await item(5, 100, 4)
    const b = await sc.recordBatch(actor, { inventoryId: inv, lot: `${stamp}-RES`, expiresOn: '2026-01-01', receivedQty: 5 })
    assert.equal((await refusal(sc.writeOffBatch(actor, { id: b.id, reason: 'Expired' })))?.code, 'RESERVED')
    await sc.deleteBatch(actor, b.id)
    assert.equal(await qty(inv), 5)
    assert.match((await refusal(sc.recordBatch(actor, { inventoryId: inv, lot: 'x', receivedQty: 1, receivedOn: '2099-01-01' })))!.message, /future/)
  })
})

describe('the till and deleted products', () => {
  it('the till learns of an expired lot still on the shelf, per option, and not of one that is in date or written off', async () => {
    const inv = await item(9, 200)
    const productId = (await db.inventoryItem.findUnique({ where: { id: inv } })).productId
    await sc.recordBatch(actor, { inventoryId: inv, lot: `${stamp}-EXP`, expiresOn: '2026-01-15', receivedQty: 5, receivedOn: '2025-12-01' })
    await sc.recordBatch(actor, { inventoryId: inv, lot: `${stamp}-OK`, expiresOn: '2099-01-01', receivedQty: 6, receivedOn: '2026-06-01' })
    let seen = (await sc.expiredOnShelf([productId], locationId, new Date('2026-12-24T12:00:00Z'))).get(productId)
    // 9 on hand: 6 are the in-date lot, 3 left of the expired one.
    assert.deepEqual(seen?.[''], { units: 3, lot: `${stamp}-EXP`, expiresOn: '2026-01-15' })
    const b = await db.stockBatch.findFirst({ where: { lot: `${stamp}-EXP` } })
    await sc.writeOffBatch(actor, { id: b.id, reason: 'Expired' })
    seen = (await sc.expiredOnShelf([productId], locationId, new Date('2026-12-24T12:00:00Z'))).get(productId)
    assert.equal(seen, undefined)
  })

  it('a product deleted with stock takes it out of the books at average cost, at once', async () => {
    const { deleteProductCascade } = await import('@/lib/product-delete')
    const inv = await item(4, 350)
    const product = await db.product.findFirst({ where: { inventory: { some: { id: inv } } }, include: { inventory: true } })
    await deleteProductCascade(db, product, actor.id)
    assert.equal(await db.product.count({ where: { id: product.id } }), 0)
    assert.deepEqual(await net(`productdel:${product.id}`), { stock: -1400, stock_adjustments: 1400 })
  })
})
