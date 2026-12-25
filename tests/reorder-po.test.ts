import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { reorderDrafts } from '@/lib/reorder-po'

// What to reorder -> draft purchase orders (docs/reorder-purchase-orders-2026-12.md): grouped by supplier, priced at
// the last cost paid, else the product's cost, else 0.
describe('reorder drafts', () => {
  it('one group per supplier (case ignored), no-supplier last, last cost first', () => {
    const products = new Map([
      ['a', { vendor: 'Acme', costPrice: 500 }], ['b', { vendor: ' acme ', costPrice: 300 }],
      ['c', { vendor: 'Beta', costPrice: null }], ['d', { vendor: null, costPrice: 100 }],
    ])
    const last = new Map([['a:', 420], ['b:v1', 250]])
    const g = reorderDrafts([
      { productId: 'a', variantId: null, quantity: 10 }, { productId: 'b', variantId: 'v1', quantity: 2 },
      { productId: 'c', variantId: null, quantity: 3 }, { productId: 'd', variantId: null, quantity: 1 }, { productId: 'gone', variantId: null, quantity: 5 },
    ], products, last)
    assert.deepEqual(g.map(x => x.supplier), ['Acme', 'Beta', null])
    assert.deepEqual(g[0].items.map(i => [i.productId, i.unitCost, i.totalCost, i.costFrom]), [['a', 420, 4200, 'last'], ['b', 250, 500, 'last']])
    assert.deepEqual(g[1].items.map(i => [i.unitCost, i.costFrom]), [[0, 'none']])
    assert.deepEqual(g[2].items.map(i => [i.unitCost, i.costFrom]), [[100, 'product']])
  })
})
