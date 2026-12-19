import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { freeDeliveryFrom, firstDeliveryArea } from '@/lib/free-delivery-shared'
import { applyCartValidation } from '@/lib/cart-sync'

// Bugs found in the December 2026 storefront audit (browser-tested on a phone and a desktop), kept fixed.
const read = (path: string) => readFileSync(path, 'utf8')

describe('cart and stock', () => {
  it('the stock check runs when a quantity changes, not only when a line is added or removed', () => {
    // Adding something already in the cart only raises its quantity: a shopper reached 9 of an option with 3 in
    // stock and was refused only after filling in checkout.
    const provider = read('components/cart-provider.tsx')
    assert.match(provider, /const lineSignature = items\.map\(i => `\$\{keyOf\(i\)\}=\$\{i\.quantity\}`\)/)
    assert.match(provider, /setTimeout\(\(\) => \{[\s\S]*?fetch\('\/api\/cart\/validate'/)
  })
  it('a quantity above the stock is lowered to it, with the notice the bar and cart show', () => {
    const { items, changes } = applyCartValidation(
      [{ productId: 'p', variantId: 'red', name: 'Bundle — Red', price: 7900, quantity: 9 }],
      [{ productId: 'p', variantId: 'red', status: 'ok', price: 7900, available: 3 }],
    )
    assert.equal(items[0].quantity, 3)
    assert.deepEqual(changes, ['Only 3 of Bundle — Red left. Your quantity was updated.'])
    assert.match(read('components/cart-added-bar.tsx'), /notices\.find\(n => n\.includes\(lastAdded\.name\)\)/)
  })
  it('the product page counts what is already in the cart against the stock, and says so', () => {
    const page = read('components/aliexpress-product.tsx')
    assert.match(page, /const roomLeft = stockLimited \? Math\.max\(0, available - inCart\) : Infinity/)
    assert.match(page, /const purchaseAllowed = canSell && \(!stockLimited \|\| qty <= roomLeft\)/)
    assert.match(page, /disabled=\{stockLimited && qty >= roomLeft\} aria-label=\{t\('Increase quantity'\)\}/)
    assert.match(page, /className="aliCartFull" role="status"/)
  })
  it('Buy now checks out this product only; the rest of the cart stays, unticked', () => {
    assert.match(read('components/aliexpress-product.tsx'), /addItem\(item, false\)\n    selectOnly\(keyOf\(item\)\)/)
    assert.match(read('components/cart-provider.tsx'), /selectOnly: key => setSelected\(\{ \.\.\.Object\.fromEntries\(items\.map\(x => \[keyOf\(x\), false\]\)\), \[key\]: true \}\)/)
  })
})

describe('free delivery is promised exactly as checkout charges it', () => {
  it('the matching rate decides: its own free-above amount, never free without one, always free at price 0', () => {
    assert.equal(freeDeliveryFrom({ price: 500, freeAbove: 10000 }), 10000)
    assert.equal(freeDeliveryFrom({ price: 500, freeAbove: null }), null)
    assert.equal(freeDeliveryFrom({ price: 0, freeAbove: null }), 0)
    assert.equal(freeDeliveryFrom(null), null)
    assert.equal(firstDeliveryArea({ design: 'market', delivery: { areas: 'Beirut | 2–3 days\nMetn | 3–5 days' } }), 'Beirut')
    assert.equal(firstDeliveryArea({ design: 'classic', delivery: { areas: 'Beirut | 2 days' } }), '')
  })
  it('the cart, its drawer, the product delivery line and the delivery note use it, not the store-wide amount alone', () => {
    for (const path of ['components/aliexpress-cart.tsx', 'components/store-nav-fixed.tsx']) {
      const source = read(path)
      assert.match(source, /useFreeDeliveryFrom\(useShopperArea\(firstDeliveryArea\(theme\)\)/, path)
      assert.doesNotMatch(source, /checkout\?\.freeShippingThreshold/, path)
    }
    assert.match(read('components/delivery-promise.tsx'), /const freeAbove = rate \? \(freeDeliveryFrom\(rate\) \?\? 0\)/)
    assert.match(read('components/shipping-note.tsx'), /const cents = useFreeDeliveryFrom\(useShopperArea\(defaultArea\)\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /const free = useFreeDeliveryAmount\(firstDeliveryArea\(theme\)\)/)
    // The rates endpoint is limited per visitor and checkout needs it: the drawer in every page's header asks only
    // while it is open, and answers are kept for a few minutes (a crawl of the store hit the limit before this).
    assert.match(read('components/store-nav-fixed.tsx'), /useFreeDeliveryFrom\(useShopperArea\(firstDeliveryArea\(theme\)\), isCartOpen\)/)
    const helper = read('components/free-delivery.ts')
    assert.match(helper, /if \(area === null \|\| !enabled\) return/)
    assert.match(helper, /localStorage\.setItem\(`ecom-rate:\$\{key\}`/)
    // Like checkout, after the quantity-deal saving: $105 with 10% off is $94.50, not free from $100.
    assert.match(read('components/aliexpress-cart.tsx'), /freeShippingThreshold - \(selectedSubtotal - dealSaving\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /const afterDeals = subtotal - dealSaving/)
    assert.match(read('lib/pricing.ts'), /calculateShipping\(country: string, subtotalAfterDiscount: number/)
    // The rule mirrored: a matching zone's rate wins, the store-wide amount only when none matches.
    const pricing = read('lib/pricing.ts')
    assert.match(pricing, /if \(rate\.freeAbove !== null && subtotalAfterDiscount >= rate\.freeAbove\) return \{ total: 0/)
  })
})

describe('keyboard and screen readers', () => {
  it('search suggestions can be reached with the keyboard (combobox: arrows, Enter, Escape)', () => {
    const nav = read('components/store-nav-fixed.tsx')
    assert.match(nav, /role="combobox"/)
    assert.match(nav, /aria-activedescendant=/)
    assert.match(nav, /<div id="nav-search-results" role="listbox"/)
    assert.match(nav, /role="option" aria-selected=\{i === activeResult\}/)
    assert.match(nav, /e\.key === 'Enter' && activeResult >= 0/)
  })
  it('applying a discount code or gift card keeps focus in the form', () => {
    const checkout = read('app/checkout/page.tsx')
    assert.match(checkout, /focusAfterQuote\.current = 'code'\n    document\.getElementById\('co-discount'\)\?\.focus\(\)/)
    assert.match(checkout, /document\.getElementById\('co-discount-remove'\) \|\| document\.getElementById\('co-discount'\)/)
    assert.match(checkout, /id="co-gift-remove"/)
  })
  it('after a failed sign-in the cursor waits in the form again', () => {
    assert.match(read('app/account/login/page.tsx'), /autoFocus=\{invalid \|\| rateLimited\}/)
  })
})
