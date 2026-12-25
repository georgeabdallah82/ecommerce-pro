import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { itemKey, listPrice, type ListForPricing } from '@/lib/price-lists-shared'

const list = (discountBps: number, items: [string, string, number][] = []): ListForPricing => ({ id: 'l', name: 'Wholesale', discountBps, items: new Map(items.map(([p, v, price]) => [itemKey(p, v), price])) })

describe('price lists', () => {
  it('the exact option first, then the whole product, then the percentage off, then the usual price', () => {
    const l = list(1000, [['p1', 'v1', 700], ['p1', '', 800]])
    assert.deepEqual(listPrice(l, { productId: 'p1', variantId: 'v1', ownPrice: 1000 }), { price: 700, fromList: true })
    assert.deepEqual(listPrice(l, { productId: 'p1', variantId: 'v2', ownPrice: 1000 }), { price: 800, fromList: true })
    assert.deepEqual(listPrice(l, { productId: 'p1', variantId: null, ownPrice: 1000 }), { price: 800, fromList: true })
    assert.deepEqual(listPrice(l, { productId: 'p2', variantId: null, ownPrice: 1999 }), { price: 1799, fromList: true })
    assert.deepEqual(listPrice(list(0), { productId: 'p2', variantId: null, ownPrice: 1999 }), { price: 1999, fromList: false })
    assert.deepEqual(listPrice(null, { productId: 'p2', variantId: null, ownPrice: 1999 }), { price: 1999, fromList: false })
  })

  it('a price of 0 on the list is a real price (free for this customer), not "no price"', () => {
    assert.deepEqual(listPrice(list(1000, [['p1', '', 0]]), { productId: 'p1', variantId: null, ownPrice: 500 }), { price: 0, fromList: true })
  })
})
