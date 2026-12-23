import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { exactInCatalog, pendingReceipt, searchCatalog, type Catalog, type QueuedSale } from '@/components/pos-offline'

const catalog: Catalog = {
  at: '2026-12-23T10:00:00.000Z',
  receipt: { settings: { name: 'Yalla Haul', logoUrl: '', address: 'Hamra', phone: '', taxId: '', header: '', footer: 'Thanks', policy: '', paper: '80', showSku: true, showLbpTotal: false }, timezone: 'Asia/Beirut' },
  products: [
    { id: 'p1', name: 'Glass Jar', sku: 'JAR-1', barcode: '6290000000011', price: 1500, image: null, stock: 4, pool: 'p1:shared', pools: { 'p1:shared': 4 }, variants: [] },
    { id: 'p2', name: 'Tea Towel', sku: 'TOW', barcode: null, price: 900, image: null, stock: 6, pool: null, pools: { 'p2:shared': 6 }, variants: [{ id: 'v1', name: 'Blue', sku: 'TOW-B', barcode: '6290000000028', price: 900, pool: 'p2:shared', stock: 6 }] },
  ],
}

describe('the product list kept on the till', () => {
  it('finds by name, SKU, barcode and option, like the server', () => {
    assert.deepEqual(searchCatalog(catalog, 'jar').map(p => p.id), ['p1'])
    assert.deepEqual(searchCatalog(catalog, 'tow-b').map(p => p.id), ['p2'])
    assert.deepEqual(searchCatalog(catalog, 't').map(p => p.id), ['p2'], 'one letter: starts with')
    assert.equal(searchCatalog(catalog, '').length, 2)
    assert.deepEqual(searchCatalog(null, 'jar'), [])
  })
  it('a scan is an exact barcode or SKU, of an option or a product', () => {
    assert.deepEqual(exactInCatalog(catalog, '6290000000028'), { product: catalog.products[1], variantId: 'v1' })
    assert.deepEqual(exactInCatalog(catalog, 'JAR-1'), { product: catalog.products[0], variantId: null })
    assert.equal(exactInCatalog(catalog, '629000'), null)
  })
})

describe('the pending receipt', () => {
  const sale: QueuedSale = {
    clientRef: 'abcdef123456', terminalId: 'till-0001', cashierId: 'c1', offline: { madeAt: '2026-12-23T11:00:00.000Z', shiftId: 's1' },
    lines: [{ productId: 'p1', variantId: null, quantity: 2, unitPrice: 1500, name: 'Glass Jar', sku: 'JAR-1' }], discount: 0, expectedTotal: 3000,
    tenders: [{ method: 'CASH', amount: 5000 }], rate: null, changeCurrency: 'USD', note: '',
    summary: { cashReceived: 5000, change: 2000, changeLbp: 0, register: 'Front', cashier: 'Rana' },
  }
  it('uses the shop\'s template, says the sale was made offline, and carries the money as charged', () => {
    const r = pendingReceipt(sale, catalog, 'USD')!
    assert.equal(r.number, 'PENDING-123456')
    assert.match(r.store.header, /internet was down/)
    assert.equal(r.store.name, 'Yalla Haul'); assert.equal(r.paper, '80'); assert.equal(r.timezone, 'Asia/Beirut')
    assert.equal(r.total, 3000); assert.equal(r.subtotal, 3000)
    assert.deepEqual(r.change, { currency: 'USD', cents: 2000, lbp: 0 })
    assert.equal(r.link, '')
  })
  it('none without a template on the till', () => assert.equal(pendingReceipt(sale, { ...catalog, receipt: null }, 'USD'), null))
})

describe('the till and the server', () => {
  const till = readFileSync('components/pos-till.tsx', 'utf8')
  const route = readFileSync('app/api/pos/sale/route.ts', 'utf8')
  it('offline, the till takes cash only and keeps the sale with its own reference', () => {
    assert.match(till, /TENDER_METHODS\.filter\(m => \(online \|\| m === 'CASH' \|\| m === 'CASH_LBP'\)/)
    assert.match(till, /if \(!onlineRef\.current\) \{ keepOffline\(\); return \}/)
    assert.match(till, /clientRef: saleRef, terminalId, cashierId, offline: \{ madeAt: new Date\(\)\.toISOString\(\), shiftId: session!\.shift!\.id \}/)
    // A customer account, a code, a gift card, an exchange, a changed price or a discount above the limit need the server.
    assert.match(till, /if \(account \|\| coupon \|\| exchange \|\| giftCode\.trim\(\)\)/)
    assert.match(till, /if \(lines\.some\(l => l\.override\) \|\| needsDiscountApproval\)/)
  })
  it('a lost answer keeps a cash sale with the same reference, so it is never recorded twice', () => {
    assert.match(till, /setOnline\(false\); if \(keepOffline\(\)\) return/)
  })
  it('the shift is not ended while sales kept offline wait', () => {
    assert.match(till, /if \(queuedSales\(terminalId\)\.length\) \{ setNotice/)
  })
  it('the sale API sends offline sales to their own path', () => {
    assert.match(route, /if \(body\?\.offline\) \{\n\s+const \{ order, replay, flags \} = await recordOfflineSale\(/)
  })
  it('the product list comes with the receipt template', () => {
    assert.match(readFileSync('app/api/pos/products/route.ts', 'utf8'), /params\.get\('catalog'\) === '1'/)
  })
  it('flagged offline sales show in Manager activity', () => {
    assert.match(readFileSync('lib/pos-history.ts', 'utf8'), /'pos\.offline_sale'\] \} \}/)
    assert.match(readFileSync('components/admin-pos-history.tsx', 'utf8'), /offline: 'Offline sale to check'/)
  })
})
