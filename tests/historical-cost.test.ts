import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { computeProfit, type ProfitOrder } from '../lib/profit'

// Profit on past sales uses what each unit cost when it was sold (OrderItem.unitCost), not today's
// Product.costPrice (docs/remediation-2026-12.md, P1-D).
const order = (o: Partial<ProfitOrder>): ProfitOrder => ({ status: 'DELIVERED', paymentStatus: 'PAID', paymentMethod: 'COD', currency: 'USD', grandTotal: 0, taxTotal: 0, shippingTotal: 0, discountTotal: 0, refunded: 0, items: [], ...o })
const none = { deliveryCostPerOrder: 0, packagingCostPerOrder: 0 }

describe('historical cost', () => {
  it('a line with a recorded cost keeps it after the product cost changes', () => {
    // Sold at cost 1000; the product now costs 3000.
    const r = computeProfit([order({ grandTotal: 5000, items: [{ productId: 'cup', name: 'Cup', quantity: 2, totalPrice: 5000, unitCost: 1000 }] })], new Map([['cup', 3000]]), none, [], 'USD')
    assert.equal(r.productCost.total, 2000)
    assert.equal(r.byProduct[0].cost, 2000)
  })

  it('a line from before costs were recorded falls back to the current cost', () => {
    const r = computeProfit([order({ grandTotal: 5000, items: [{ productId: 'cup', name: 'Cup', quantity: 2, totalPrice: 5000, unitCost: null }] })], new Map([['cup', 3000]]), none, [], 'USD')
    assert.equal(r.productCost.total, 6000)
  })

  it('no cost at all is reported as missing, not as free', () => {
    const r = computeProfit([order({ grandTotal: 5000, items: [{ productId: 'cup', name: 'Cup', quantity: 1, totalPrice: 5000 }] })], new Map(), none, [], 'USD')
    assert.equal(r.productCost.total, 0)
    assert.equal(r.byProduct[0].cost, null)
  })

  it('every place that creates an order line records its cost', () => {
    const read = (f: string) => readFileSync(f, 'utf8')
    assert.match(read('app/api/checkout/route.ts'), /unitCost: p\.costPrice \?\? null/)
    assert.match(read('lib/free-gift.ts'), /unitCost: product\.costPrice \?\? null/)
    assert.match(read('app/api/admin/orders/manual/route.ts'), /unitCost: p\.costPrice \?\? null/)
    assert.match(read('lib/draft-orders.ts'), /unitCost: byId\.get\(i\.productId\)\?\.costPrice \?\? null/)
    assert.match(read('app/api/admin/order-edits/[id]/route.ts'), /unitCost: addedCost\.get\(item\.productId\) \?\? null/)
    assert.match(read('lib/pos.ts'), /unitCost: byId\.get\(l\.productId\)\?\.costPrice \?\? null/)
    // The reports read the recorded cost first.
    assert.match(read('app/api/admin/analytics/route.ts'), /i\.unitCost \?\? costByProduct\.get\(i\.productId\)/)
    assert.match(read('app/api/admin/reports/profit/route.ts'), /unitCost: true/)
  })
})
