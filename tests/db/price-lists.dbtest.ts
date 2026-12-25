import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Customer price lists on a real PostgreSQL (docs/price-lists-2026-12.md): who gets which list, and the POS and the
// invoice screens pricing from it.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `PL${Date.now()}`
let db: any, pl: typeof import('@/lib/price-lists'), pos: typeof import('@/lib/pos')
let actor: { id: string }, lamp: string, rug: string, rugRed: string, tagId: string
let n = 0
const LIMITS = { canDiscount: false, discountLimit: null }
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code } } }
const customer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Buyer ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const price = async (userId: string | null, productId: string, variantId: string | null = null) => (await pos.priceCart([{ productId, variantId, quantity: 1 }], null, LIMITS, { customer: { userId, phone: null, email: null } })).lines[0]

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pl = await import('@/lib/price-lists'); pos = await import('@/lib/pos')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Lists test', role: 'ADMIN', passwordHash: 'x' } })).id }
  lamp = (await db.product.create({ data: { name: `${stamp} lamp`, slug: `${stamp.toLowerCase()}-lamp`, sku: `${stamp}-L`, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 50 } } } })).id
  const r = await db.product.create({ data: { name: `${stamp} rug`, slug: `${stamp.toLowerCase()}-rug`, sku: `${stamp}-R`, basePrice: 4000, status: 'ACTIVE', variants: { create: [{ name: 'Red', sku: `${stamp}-RR`, price: 4500, optionJson: '{"Colour":"Red"}' }, { name: 'Blue', sku: `${stamp}-RB`, optionJson: '{"Colour":"Blue"}' }] } }, include: { variants: true } })
  rug = r.id; rugRed = r.variants.find((v: any) => v.name === 'Red').id
  await db.inventoryItem.create({ data: { productId: rug, variantId: rugRed, quantity: 20, reserved: 0 } })
  tagId = (await db.customerTag.create({ data: { value: `resellers-${stamp.toLowerCase()}` } })).id
})

describe('price lists', () => {
  it('a chosen customer pays the list price at the POS; others pay the usual price', async () => {
    const list = await pl.savePriceList(actor, { name: `Wholesale ${stamp}`, discountPercent: '10' })
    await pl.setListPrice(actor, { listId: list.id, productId: lamp, price: 750 })
    await pl.setListPrice(actor, { listId: list.id, productId: rug, variantId: rugRed, price: 3900 })
    const buyer = await customer(), walkIn = await customer()
    await pl.assignCustomer(actor, { userId: buyer, listId: list.id })
    const l = await price(buyer, lamp)
    assert.equal(l.unitPrice, 750)
    assert.equal(l.ownPrice, 1000)
    assert.equal(l.priceList, list.name)
    assert.equal((await price(buyer, rug, rugRed)).unitPrice, 3900, 'the option\'s own list price')
    assert.equal((await price(walkIn, lamp)).unitPrice, 1000)
    assert.equal((await price(null, lamp)).priceList, null)
    // A changed price at the POS is still only allowed below the customer's price.
    assert.match((await refusal(pos.priceCart([{ productId: lamp, quantity: 1, price: 800, reason: 'Loyal' }], null, { canDiscount: true, discountLimit: null }, { customer: { userId: buyer, phone: null, email: null } })))!.message, /lower than 7\.50/)
  })

  it('a tag gives the list to every tagged customer; a customer\'s own list wins; a list turned off falls back', async () => {
    const tagged = await pl.savePriceList(actor, { name: `Resellers ${stamp}`, discountPercent: '20', customerTagId: tagId })
    const own = await pl.savePriceList(actor, { name: `VIP ${stamp}` })
    await pl.setListPrice(actor, { listId: own.id, productId: lamp, price: 500 })
    const a = await customer(), b = await customer()
    await db.customerTagMember.createMany({ data: [{ tagId, customerId: a }, { tagId, customerId: b }] })
    assert.equal((await price(a, lamp)).unitPrice, 800, '20% off from the tag')
    await pl.assignCustomer(actor, { userId: b, listId: own.id })
    assert.equal((await price(b, lamp)).unitPrice, 500, 'their own list wins')
    await pl.savePriceList(actor, { id: own.id, name: own.name, active: false })
    assert.equal((await price(b, lamp)).unitPrice, 800, 'their own list off: the tag\'s list')
    await pl.savePriceList(actor, { id: tagged.id, name: tagged.name, discountPercent: '20', customerTagId: tagId, active: false })
    assert.equal((await price(a, lamp)).unitPrice, 1000, 'both off: the usual price')
  })

  it('the invoice screens get the customer\'s price; removing a price or a customer goes back; deleting a list keeps nothing', async () => {
    const list = await pl.savePriceList(actor, { name: `Trade ${stamp}`, discountPercent: '5' })
    await pl.setListPrice(actor, { listId: list.id, productId: lamp, price: 900 })
    const buyer = await customer()
    await pl.assignCustomer(actor, { userId: buyer, listId: list.id })
    const found = await pl.productsForCustomer(buyer, stamp)
    assert.equal(found.list?.name, list.name)
    assert.equal(found.products.find(p => p.productId === lamp)!.price, 900)
    assert.equal(found.products.find(p => p.productId === rug && p.variantId === rugRed)!.price, 4275, '5% off 45.00')
    await pl.setListPrice(actor, { listId: list.id, productId: lamp, price: null })
    assert.equal((await price(buyer, lamp)).unitPrice, 950, 'back to the percentage off')
    await pl.assignCustomer(actor, { userId: buyer, listId: null })
    assert.equal((await price(buyer, lamp)).unitPrice, 1000)
    await pl.assignCustomer(actor, { userId: buyer, listId: list.id })
    await pl.deletePriceList(actor, list.id)
    assert.equal(await db.priceListCustomer.count({ where: { userId: buyer } }), 0)
    assert.equal(await db.priceListItem.count({ where: { priceListId: list.id } }), 0)
    assert.ok(await db.auditLog.findFirst({ where: { entityId: list.id, action: 'price_list.deleted' } }))
  })

  it('refuses a duplicate name, a percentage over 90, a price list for staff, an option of another product', async () => {
    await pl.savePriceList(actor, { name: `Dup ${stamp}` })
    assert.match((await refusal(pl.savePriceList(actor, { name: `Dup ${stamp}` })))!.message, /has that name/)
    assert.match((await refusal(pl.savePriceList(actor, { name: `Big ${stamp}`, discountPercent: '95' })))!.message, /0 to 90/)
    const list = await pl.savePriceList(actor, { name: `Rules ${stamp}` })
    assert.match((await refusal(pl.assignCustomer(actor, { userId: actor.id, listId: list.id })))!.message, /customer accounts/)
    assert.match((await refusal(pl.setListPrice(actor, { listId: list.id, productId: lamp, variantId: rugRed, price: 100 })))!.message, /not on this product/)
    assert.match((await refusal(db.priceListItem.create({ data: { priceListId: list.id, productId: lamp, price: -1 } })))!.message, /price_range|check constraint/)
  })
})
