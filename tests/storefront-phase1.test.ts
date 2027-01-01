import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { cartEstimate } from '../lib/cart-estimate'

// Storefront phase 1 (docs/storefront-refresh-2026-12.md): trust and accessibility fixes from the 2027-01 critique.
const read = (p: string) => readFileSync(p, 'utf8')

describe('cart estimate adds up as checkout does', () => {
  it('takes the quantity-deal saving off and adds the area delivery price', () => {
    // The critique's case: $40 of items, "You save $4", $5 delivery to Beirut -> checkout $41.
    assert.deepEqual(cartEstimate({ subtotal: 4000, dealSaving: 400, coupon: null, quote: { price: 500, freeAbove: 10000 }, free: false }), { discount: 400, byCode: false, delivery: 500, total: 4100 })
  })
  it('free delivery counts as 0, an unknown rate stays out of the total', () => {
    assert.equal(cartEstimate({ subtotal: 12000, dealSaving: 0, coupon: null, quote: { price: 500, freeAbove: 10000 }, free: true }).total, 12000)
    const unknown = cartEstimate({ subtotal: 4000, dealSaving: 0, coupon: null, quote: null, free: false })
    assert.equal(unknown.delivery, null)
    assert.equal(unknown.total, 4000)
  })
  it('an accepted code replaces the deals and can make delivery free', () => {
    const e = cartEstimate({ subtotal: 4000, dealSaving: 400, coupon: { afterDiscounts: 3000, freeShipping: true }, quote: { price: 500 }, free: false })
    assert.deepEqual(e, { discount: 1000, byCode: true, delivery: 0, total: 3000 })
    // A refused code (an error) changes nothing: the deal still applies.
    assert.equal(cartEstimate({ subtotal: 4000, dealSaving: 400, coupon: { error: 'Expired' }, quote: null, free: false }).total, 3600)
  })
})

describe('quantity deals are real buttons with a price per item', () => {
  it('works out the price for the quantity and per item', async () => {
    const { tierPrice } = await import('../components/selling-client')
    assert.ok(read('components/selling-client.tsx').includes('<button type="button" className="qtyDealPick" aria-pressed={quantity === tier.quantity}'))
    // "Buy 2, save 10%" on a $79 item: 2 for $142.20, $71.10 each. "3 for $20" : $6.67 each.
    assert.deepEqual(tierPrice({ quantity: 2, kind: 'percent', value: 10 }, 7900), { total: 14220, each: 7110 })
    assert.deepEqual(tierPrice({ quantity: 3, kind: 'total', value: 2000 }, 7900), { total: 2000, each: 667 })
    assert.equal(tierPrice({ quantity: 2, kind: 'percent', value: 10 }, 0), null)
  })
  it('the product page passes the quantity, the setter and the stock limit', () => {
    assert.ok(read('components/aliexpress-product.tsx').includes('<QuantityDealsBox deals={quantityDeals} unitPrice={shownPrice} currency={theme.currency || \'USD\'} quantity={qty} onPick={canSell && showQuantity ? setQty : undefined} maxQuantity={stockLimited ? Math.max(1, roomLeft) : 99} />'))
  })
})

describe('top bar, delivery area and focus', () => {
  it('the layout hands the server-worked free-delivery amount to the top bar', () => {
    assert.ok(read('app/layout.tsx').includes("const freeDeliveryLabel = await defaultFreeDeliveryLabel(theme, storefrontSettings.get('store.country') || 'Lebanon')"))
    assert.ok(read('components/store-nav-fixed.tsx').includes('const free = useFreeDeliveryAmount(firstDeliveryArea(theme)) || freeDeliveryLabel'))
  })
  it('checkout starts from the first delivery area when none is picked', () => {
    assert.ok(read('app/checkout/page.tsx').includes('else if (list.length && !area) setArea(list[0].name)'))
  })
  it('header controls get a solid ink focus ring; the spotlight text a deeper shade', () => {
    const css = read('app/storefront-refresh.css')
    assert.match(css, /html body\.mk \.mkHeader :is\(a, button, input, select\):focus-visible \{ outline: 3px solid #121212 !important;/)
    assert.match(css, /html body\.mk \.mkSpotText \{ background: linear-gradient\(0deg, rgba\(0, 0, 0, \.82\) 0%/)
  })
  it('the cart shows the real delivery facts instead of "Your order is protected."', () => {
    const cart = read('components/aliexpress-cart.tsx')
    assert.ok(!cart.includes("t('Your order is protected.')"))
    assert.ok(cart.includes('<DeliveryPromise area={shopperArea || undefined}'))
  })
})
