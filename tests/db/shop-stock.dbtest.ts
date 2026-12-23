import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Shop stock apart from online stock (lib/shop-stock.ts, docs/till-2026-12.md round 4), on a real PostgreSQL.
// The shop location is set for THIS test process only (setShopLocationForTests): test files run in parallel, and the
// shared setting would change what every other POS test may sell. The real setting is read once, inside a
// transaction that is rolled back, so no other connection ever sees it.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/shop-stock.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `SHOP-${Date.now()}`
const T = 'shop-stock-terminal-1'
const PRICE = 1000
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), shop: typeof import('@/lib/shop-stock'), inventory: typeof import('@/lib/inventory'), onlineReturns: typeof import('@/lib/returns'), card: typeof import('@/lib/card-stock'), posStock: typeof import('@/lib/pos-stock')
let warehouse = '', shopLoc = '', productId = '', optionProduct = '', optionId = '', registerId = '', shiftId = '', cashier: any
let n = 0
const ref = () => `${stamp}-${++n}`

// Rolls a transaction back after running fn, so nothing it wrote is ever seen.
class Rollback extends Error {}
async function inRolledBack<T>(fn: (tx: any) => Promise<T>): Promise<T> {
  let out: T
  try { await db.$transaction(async (tx: any) => { out = await fn(tx); throw new Rollback() }) } catch (e) { if (!(e instanceof Rollback)) throw e }
  return out!
}
const rowAt = async (product: string, location: string, variantId: string | null = null) => db.inventoryItem.findFirst({ where: { productId: product, variantId, locationId: location } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); shop = await import('@/lib/shop-stock')
  inventory = await import('@/lib/inventory'); onlineReturns = await import('@/lib/returns'); card = await import('@/lib/card-stock'); posStock = await import('@/lib/pos-stock')
  const auth = await import('@/lib/auth')
  warehouse = (await db.storeLocation.create({ data: { name: `${stamp} warehouse`, handle: `${stamp.toLowerCase()}-w` } })).id
  shopLoc = (await db.storeLocation.create({ data: { name: `${stamp} shop`, handle: `${stamp.toLowerCase()}-s` } })).id
  // 10 at the warehouse, 3 at the shop.
  productId = (await db.product.create({ data: { name: `${stamp} cup`, slug: stamp.toLowerCase(), sku: stamp, basePrice: PRICE, status: 'ACTIVE', inventory: { create: [{ quantity: 10, locationId: warehouse }, { quantity: 3, locationId: shopLoc }] } } })).id
  // An option with stock rows of its own, only at the warehouse; the product's shared rows are at the shop.
  const p2 = await db.product.create({ data: { name: `${stamp} mug`, slug: `${stamp.toLowerCase()}-m`, sku: `${stamp}-M`, basePrice: PRICE, status: 'ACTIVE', variants: { create: [{ name: 'Blue', sku: `${stamp}-MB`, price: PRICE, optionJson: '{}' }] } }, include: { variants: true } })
  optionProduct = p2.id; optionId = p2.variants[0].id
  await db.inventoryItem.create({ data: { productId: optionProduct, variantId: optionId, quantity: 5, locationId: warehouse } })
  await db.inventoryItem.create({ data: { productId: optionProduct, variantId: null, quantity: 4, locationId: shopLoc } })
  cashier = await db.user.create({ data: { email: `${stamp.toLowerCase()}-cashier@example.com`, name: 'cashier test', role: 'SUPPORT', passwordHash: await auth.hashPassword('cashier-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  registerId = (await db.posRegister.create({ data: { name: `${stamp} till` } })).id
  shiftId = (await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 50_000, openingLbp: 0 })).id
})

after(async () => {
  shop.setShopLocationForTests(undefined)
  // Every delete names what this test made. A filter on an id that was never set (setup failed before making it) is
  // undefined, which Prisma reads as "no filter": it would delete every row. So ids go through only(), never bare.
  const only = (...ids: string[]) => ({ in: ids.filter(Boolean) })
  const orders = await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })
  const ids = orders.map((o: any) => o.id)
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId: only(productId, optionProduct) } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shiftId: only(shiftId) } })
  await db.posShift.deleteMany({ where: { registerId: only(registerId) } })
  await db.posRegister.deleteMany({ where: { id: only(registerId) } })
  await db.inventoryItem.deleteMany({ where: { productId: only(productId, optionProduct) } })
  await db.productVariant.deleteMany({ where: { productId: only(optionProduct) } })
  await db.product.deleteMany({ where: { id: only(productId, optionProduct) } })
  await db.storeLocation.deleteMany({ where: { id: only(warehouse, shopLoc) } })
  await db.user.deleteMany({ where: { id: only(cashier?.id) } })
})

const sale = (product: string, quantity: number, variantId: string | null = null) => pos.createPosSale(cashier, {
  clientRef: ref(), terminalId: T, expectedTotal: PRICE * quantity, lines: [{ productId: product, variantId, quantity }], tenders: [{ method: 'CASH', amount: PRICE * quantity }], discount: null,
} as any, { canDiscount: true, discountLimit: null })

describe('shop stock apart from online stock', () => {
  it('reads the setting: a saved location, nothing, or a location that is gone', async () => {
    shop.setShopLocationForTests(undefined)
    const seen = await inRolledBack(async tx => {
      await tx.setting.upsert({ where: { key: shop.SHOP_LOCATION_KEY }, create: { key: shop.SHOP_LOCATION_KEY, value: shopLoc }, update: { value: shopLoc } })
      const saved = await shop.getShopLocationId(tx)
      await tx.setting.update({ where: { key: shop.SHOP_LOCATION_KEY }, data: { value: 'no-such-location' } })
      const gone = await shop.getShopLocationId(tx)
      await tx.setting.update({ where: { key: shop.SHOP_LOCATION_KEY }, data: { value: '' } })
      const empty = await shop.getShopLocationId(tx)
      return { saved, gone, empty }
    })
    assert.deepEqual(seen, { saved: shopLoc, gone: null, empty: null })
  })

  it('shared (no shop location): the POS sees every row', async () => {
    shop.setShopLocationForTests(null)
    const p = await db.product.findUnique({ where: { id: productId }, include: { inventory: true, variants: true } })
    assert.equal(posStock.stockView(p, null).total, 13)
  })

  it('separate: the POS sees and sells only the shop, never the warehouse', async () => {
    shop.setShopLocationForTests(shopLoc)
    const p = await db.product.findUnique({ where: { id: productId }, include: { inventory: true, variants: true } })
    assert.equal(posStock.stockView(p, shopLoc).total, 3)
    await sale(productId, 3)
    assert.equal((await rowAt(productId, shopLoc)).quantity, 0)
    assert.equal((await rowAt(productId, warehouse)).quantity, 10, 'the warehouse is untouched')
    await assert.rejects(sale(productId, 1), /out of stock/)
    assert.equal((await rowAt(productId, warehouse)).quantity, 10)
  })

  it('separate: the website never takes the shop\'s stock', async () => {
    shop.setShopLocationForTests(shopLoc)
    const p = await db.product.findUnique({ where: { id: productId }, include: { inventory: true } })
    await assert.rejects(inRolledBack(tx => inventory.reserveStock(tx, p, null, 11, `${stamp}-online`)), /Not enough stock/)
    const taken = await inRolledBack(tx => inventory.reserveStock(tx, p, null, 10, `${stamp}-online`))
    assert.deepEqual(taken.map(t => [t.locationId, t.quantity]), [[warehouse, 10]])
    // Product cards and the product page count the website's stock only.
    const shopRow = await rowAt(productId, shopLoc)
    await db.inventoryItem.update({ where: { id: shopRow.id }, data: { quantity: 7 } })
    const cardRow = await db.product.findUnique({ where: { id: productId }, select: { trackInventory: true, continueSellingWhenOutOfStock: true, ...card.CARD_STOCK_INCLUDE } })
    assert.equal(card.stockLeft(cardRow, shopLoc).product, 10)
    assert.equal(card.stockLeft(cardRow, null).product, 17)
    await db.inventoryItem.update({ where: { id: shopRow.id }, data: { quantity: 0 } })
  })

  it('an option with rows of its own only at the warehouse is out of stock at the shop, not sold from shared rows', async () => {
    shop.setShopLocationForTests(shopLoc)
    const p = await db.product.findUnique({ where: { id: optionProduct }, include: { inventory: true, variants: true } })
    const view = posStock.stockView(p, shopLoc)
    assert.equal(view.pools[view.variantPools[optionId]], 0)
    await assert.rejects(sale(optionProduct, 1, optionId), /out of stock|Not enough stock/)
    assert.equal((await rowAt(optionProduct, shopLoc)).quantity, 4, 'the shared rows at the shop are untouched')
  })

  it('a POS return goes back on the shop\'s shelf', async () => {
    shop.setShopLocationForTests(shopLoc)
    await db.inventoryItem.update({ where: { id: (await rowAt(productId, shopLoc)).id }, data: { quantity: 2 } })
    const { order } = await sale(productId, 2)
    const [item] = await db.orderItem.findMany({ where: { orderId: order.id } })
    await returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity: 2, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: 2 * PRICE, refundMethod: 'CASH' } as any, T)
    assert.equal((await rowAt(productId, shopLoc)).quantity, 2)
    assert.equal((await rowAt(productId, warehouse)).quantity, 10)
  })

  it('an admin return goes back where the order was sold: the website\'s stock, or the shop\'s, made if missing', async () => {
    shop.setShopLocationForTests(shopLoc)
    const item = { productId, variantId: null, name: 'cup' } as any
    const online = await inRolledBack(async tx => { await onlineReturns.restockReturnEntries(tx, [{ orderItemId: 'x', quantity: 1, item }], `${stamp}-r1`, 'test'); return [(await tx.inventoryItem.findFirst({ where: { productId, locationId: warehouse } })).quantity, (await tx.inventoryItem.findFirst({ where: { productId, locationId: shopLoc } })).quantity] })
    assert.deepEqual(online, [11, 2])
    const atShop = await inRolledBack(async tx => { await onlineReturns.restockReturnEntries(tx, [{ orderItemId: 'x', quantity: 1, item }], `${stamp}-r2`, 'test', 'shop'); return [(await tx.inventoryItem.findFirst({ where: { productId, locationId: warehouse } })).quantity, (await tx.inventoryItem.findFirst({ where: { productId, locationId: shopLoc } })).quantity] })
    assert.deepEqual(atShop, [10, 3])
    // The option's own rows are only at the warehouse: a shop return makes the option a row at the shop.
    const made = await inRolledBack(async tx => { await onlineReturns.restockReturnEntries(tx, [{ orderItemId: 'x', quantity: 1, item: { productId: optionProduct, variantId: optionId, name: 'mug' } as any }], `${stamp}-r3`, 'test', 'shop'); return tx.inventoryItem.findFirst({ where: { productId: optionProduct, variantId: optionId, locationId: shopLoc } }) })
    assert.equal(made?.quantity, 1)
  })
})
