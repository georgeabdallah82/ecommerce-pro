import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { gtinCheckDigit, gtinTypo, inStoreCode, inStoreNumber, isInStoreCode, isValidGtin, looksLikeGtin } from '@/lib/barcode-codes'
import { parseTargets } from '@/lib/barcodes'
import { LABEL_LAYOUTS } from '@/lib/labels'

const read = (path: string) => readFileSync(path, 'utf8')

describe('barcodes: check digits and the shop\'s own codes', () => {
  it('checks real retail barcodes (EAN-13, UPC-A, EAN-8, GTIN-14)', () => {
    for (const good of ['6291041500213', '4006381333931', '036000291452', '96385074', '10012345678902']) assert.ok(isValidGtin(good), good)
    assert.equal(isValidGtin('6291041500214'), false)
    assert.equal(gtinCheckDigit('629104150021'), 3)
  })
  it('flags a retail-looking code with a wrong last digit, and nothing else', () => {
    assert.equal(gtinTypo('6291041500214'), true)
    assert.equal(gtinTypo('6291041500213'), false)
    assert.equal(gtinTypo('SKU-004'), false)
    assert.equal(gtinTypo('12345'), false)
    assert.equal(gtinTypo(null), false)
    assert.equal(looksLikeGtin('12345678'), true)
  })
  it('makes EAN-13 shop codes in the in-store range, with a valid check digit', () => {
    assert.equal(inStoreCode(1), '2000000000015')
    assert.equal(inStoreCode(2), '2000000000022')
    for (const n of [1, 42, 123456789, 999999999]) { const c = inStoreCode(n); assert.ok(isValidGtin(c) && isInStoreCode(c) && inStoreNumber(c) === n, c) }
    assert.throws(() => inStoreCode(0)); assert.throws(() => inStoreCode(1_000_000_000))
    assert.equal(isInStoreCode('6291041500213'), false)
  })
  it('reads the chosen products, without repeats', () => {
    assert.deepEqual(parseTargets(['p1:', 'p1:', 'p2:v2']), [{ productId: 'p1', variantId: null }, { productId: 'p2', variantId: 'v2' }])
    assert.throws(() => parseTargets([]), /Choose the products/)
  })
  it('label printer sizes include 40 x 30 and 58 x 40 mm', () => {
    assert.equal(LABEL_LAYOUTS.roll_40x30.page, '40mm 30mm')
    assert.equal(LABEL_LAYOUTS.roll_58x40.page, '58mm 40mm')
  })
})

describe('barcodes: one code, one item', () => {
  it('product saves check a barcode against every other product\'s and option\'s barcode and SKU', () => {
    assert.match(read('app/api/admin/products/route.ts'), /await barcodeElsewhere\(db, \[barcode, \.\.\.variants\.map/)
    assert.match(read('app/api/admin/products/[id]/route.ts'), /await barcodeElsewhere\(db,\[data\.barcode!==existing\.barcode\?data\.barcode:null/)
    const u = read('lib/product-uniqueness.ts')
    assert.match(u, /OR: \[\{ barcode: \{ in: list \} \}, \{ sku: \{ in: list \} \}\], \.\.\.notSelf/)
    assert.match(u, /OR: \[\{ barcode: \{ in: list \} \}, \{ sku: \{ in: list \} \}\], \.\.\.notOwnVariant/)
  })
  it('shop codes are given in one transaction, never over an existing barcode, and need products.manage', () => {
    const lib = read('lib/barcodes.ts')
    assert.match(lib, /if \(\(variant \?\? product\)\.barcode\) \{ skipped\+\+; continue \}/)
    assert.match(lib, /\{ requireTransaction: true \} as any\)/)
    assert.match(read('app/api/admin/inventory/barcodes/route.ts'), /requirePermission\('products\.manage'\)/)
  })
})
