import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The shop's own barcodes and one-code-one-item on a real PostgreSQL (docs/pos-barcodes-2026-12.md):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own products (BAR-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `BAR-${Date.now()}`
let db: any, barcodes: typeof import('@/lib/barcodes'), uniq: typeof import('@/lib/product-uniqueness'), codes: typeof import('@/lib/barcode-codes')
const ids: string[] = []
const make = async (tag: string, extra: object = {}) => { const p = await db.product.create({ data: { name: `${stamp} ${tag}`, slug: `${stamp.toLowerCase()}-${tag}`, sku: `${stamp}-${tag}`, basePrice: 1000, status: 'ACTIVE', ...extra }, include: { variants: true } }); ids.push(p.id); return p }

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  barcodes = await import('@/lib/barcodes'); uniq = await import('@/lib/product-uniqueness'); codes = await import('@/lib/barcode-codes')
})
after(async () => {
  await db.productVariant.deleteMany({ where: { productId: { in: ids } } })
  await db.product.deleteMany({ where: { id: { in: ids } } })
  await db.$disconnect?.()
})

describe('shop barcodes on a real database', () => {
  it('gives new, valid, unique codes to products and options without one, and leaves existing barcodes alone', async () => {
    const plain = await make('plain')
    const boxed = await make('boxed', { barcode: `${stamp}-BOX` })
    const sized = await make('sized', { variants: { create: [{ name: 'S', sku: `${stamp}-S`, optionJson: '{}' }, { name: 'M', sku: `${stamp}-M`, optionJson: '{}', barcode: `${stamp}-MBOX` }] } })
    const [s, m] = sized.variants.sort((a: any, b: any) => a.name.localeCompare(b.name)).reverse()
    const result = await barcodes.assignInStoreBarcodes([`${plain.id}:`, `${boxed.id}:`, `${sized.id}:${s.id}`, `${sized.id}:${m.id}`])
    assert.equal(result.assigned.length, 2)
    assert.equal(result.skipped, 2)
    const got = result.assigned.map(a => a.code)
    assert.ok(got.every(c => codes.isInStoreCode(c)))
    assert.equal(new Set(got).size, 2)
    assert.equal((await db.product.findUnique({ where: { id: boxed.id } })).barcode, `${stamp}-BOX`)
    assert.equal((await db.productVariant.findUnique({ where: { id: m.id } })).barcode, `${stamp}-MBOX`)
    assert.ok(codes.isInStoreCode((await db.productVariant.findUnique({ where: { id: s.id } })).barcode))
  })

  it('two people giving codes at the same moment never give the same code twice', async () => {
    const a = await make('race-a'), b = await make('race-b'), c = await make('race-c'), d = await make('race-d')
    const results = await Promise.all([barcodes.assignInStoreBarcodes([`${a.id}:`, `${b.id}:`]), barcodes.assignInStoreBarcodes([`${c.id}:`, `${d.id}:`])])
    const all = results.flatMap(r => r.assigned.map(x => x.code))
    assert.equal(all.length, 4)
    assert.equal(new Set(all).size, 4)
  })

  it('steps over a code someone already typed in as a SKU', async () => {
    const top = await db.product.findFirst({ where: { barcode: { startsWith: '200' } }, orderBy: { barcode: 'desc' }, select: { barcode: true } })
    const next = codes.inStoreCode(codes.inStoreNumber(top.barcode) + 1)
    await make('sku-in-range', { sku: next })
    const fresh = await make('after-sku')
    const { assigned } = await barcodes.assignInStoreBarcodes([`${fresh.id}:`])
    assert.notEqual(assigned[0].code, next)
  })

  it('a barcode may not be another product\'s barcode or SKU, or another product\'s option code', async () => {
    const owner = await make('owner', { barcode: `${stamp}-OWN`, variants: { create: [{ name: 'Blue', sku: `${stamp}-BLUE`, optionJson: '{}', barcode: `${stamp}-BLUEBOX` }] } })
    assert.match(String(await uniq.barcodeElsewhere(db, [`${stamp}-OWN`])), /already the barcode of/)
    assert.match(String(await uniq.barcodeElsewhere(db, [`${stamp}-owner`])), /already the SKU of/)
    assert.match(String(await uniq.barcodeElsewhere(db, [`${stamp}-BLUEBOX`])), /\(Blue\)/)
    assert.match(String(await uniq.barcodeElsewhere(db, [`${stamp}-BLUE`])), /already the SKU of .*\(Blue\)/)
    // The product's own codes are not clashes when it is saved again.
    assert.equal(await uniq.barcodeElsewhere(db, [`${stamp}-OWN`, `${stamp}-BLUEBOX`], owner.id), null)
    assert.equal(await uniq.barcodeElsewhere(db, [`${stamp}-FREE`]), null)
  })
})
