import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { couponEstimateFromQuote, freeDeliveryFrom, freeDeliveryProgress, firstDeliveryArea } from '@/lib/free-delivery-shared'
import { applyCartValidation } from '@/lib/cart-sync'
import { stockLeft } from '@/lib/card-stock'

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

describe('options that share the product\'s stock', () => {
  // Red and Blue with no stock rows of their own sell from the product's 3. Each line passed the stock check on
  // its own (3 Red, 3 Blue) and checkout then refused the order, because it counts both against the same 3.
  const line = (variantId: string, quantity: number, extra: Record<string, unknown> = {}) => ({ productId: 'p1', variantId, name: `Kit ${variantId}`, price: 10, quantity, ...extra })
  const shared = (variantId: string) => ({ productId: 'p1', variantId, status: 'ok' as const, price: 10, available: 3, pool: 'p1:shared' })

  it('lines from one pool share its stock in cart order: the first keeps its quantity, the next is cut back', () => {
    const { items, changes } = applyCartValidation([line('red', 2), line('blue', 3)], [shared('red'), shared('blue')])
    assert.deepEqual(items.map(i => [i.variantId, i.quantity]), [['red', 2], ['blue', 1]])
    assert.deepEqual(changes, ['Only 1 more of Kit blue can be added: the rest of our stock is already in your cart. Your quantity was updated.'])
  })

  it('a line whose pool is already used up is removed, saying why', () => {
    const { items, changes } = applyCartValidation([line('red', 3), line('blue', 3)], [shared('red'), shared('blue')])
    assert.deepEqual(items.map(i => [i.variantId, i.quantity]), [['red', 3]])
    assert.deepEqual(changes, ['The rest of our stock of Kit blue is already in your cart, so it was removed.'])
  })

  it('an option with its own stock is not limited by the shared pool, and lines that fit are left alone', () => {
    const own = { productId: 'p1', variantId: 'green', status: 'ok' as const, price: 10, available: 2, pool: 'p1:variant:green' }
    const { items, changes } = applyCartValidation([line('red', 3), line('green', 2)], [shared('red'), own])
    assert.deepEqual(items.map(i => [i.variantId, i.quantity]), [['red', 3], ['green', 2]])
    assert.deepEqual(changes, [])
  })

  it('the same option alone and inside a bundle draws from one pool', () => {
    const { items } = applyCartValidation([line('red', 2), line('red', 2, { bundleId: 'b1' })], [shared('red')])
    assert.deepEqual(items.map(i => i.quantity), [2, 1])
  })

  it('a response without pools still checks each line on its own', () => {
    const { items } = applyCartValidation([line('red', 2), line('blue', 3)], [{ ...shared('red'), pool: undefined }, { ...shared('blue'), pool: undefined }])
    assert.deepEqual(items.map(i => i.quantity), [2, 3])
  })

  it('the stock check names each line\'s pool by checkout\'s rule, and the product page knows which options share', () => {
    const route = read('app/api/cart/validate/route.ts')
    assert.match(route, /pool = dedicated\.length \? `\$\{product\.id\}:variant:\$\{line\.variantId\}` : `\$\{product\.id\}:shared`/)
    const stock = stockLeft({ inventory: [{ variantId: null, quantity: 3, reserved: 0 }, { variantId: 'green', quantity: 2, reserved: 0 }], variants: [{ id: 'red' }, { id: 'green' }] })
    assert.deepEqual(stock.variants, [{ id: 'red', available: 3, shared: true }, { id: 'green', available: 2, shared: false }])
    const page = read('components/aliexpress-product.tsx')
    assert.match(page, /const inCart = cartItems\.filter\(i => i\.productId === product\.id && \(ownStock \? i\.variantId === selectedVariant\.id : !i\.variantId \|\| sharedIds\.has\(i\.variantId\)\)\)/)
    assert.match(read('app/product/[slug]/page.tsx'), /shared: stock\.variants\[index\]\?\.shared \?\? true/)
  })
})

describe('free delivery is promised exactly as checkout charges it', () => {
  it('the matching rate decides: its own free-above amount, never free without one, always free at price 0', () => {
    assert.equal(freeDeliveryFrom({ price: 500, freeAbove: 10000 }), 10000)
    assert.equal(freeDeliveryFrom({ price: 500, freeAbove: null }), null)
    assert.equal(freeDeliveryFrom({ price: 0, freeAbove: null }), 0)
    assert.equal(freeDeliveryFrom(null), null)
    assert.equal(firstDeliveryArea({ design: 'market', delivery: { areas: 'Beirut | 2–3 days\nMetn | 3–5 days' } }), 'Beirut')
    assert.equal(firstDeliveryArea({ design: 'market', delivery: { enabled: false, areas: 'Beirut | 2 days' } }), '')
  })
  it('the cart, its drawer, the product delivery line and the delivery note use it, not the store-wide amount alone', () => {
    for (const path of ['components/aliexpress-cart.tsx', 'components/store-nav-fixed.tsx']) {
      const source = read(path)
      assert.match(source, /const shopperArea = useShopperArea\(firstDeliveryArea\(theme\)\)\n  const freeShippingThreshold = useFreeDeliveryFrom\(shopperArea/, path)
      assert.doesNotMatch(source, /checkout\?\.freeShippingThreshold/, path)
    }
    assert.match(read('components/delivery-promise.tsx'), /const freeAbove = rate \? \(freeDeliveryFrom\(rate\) \?\? 0\)/)
    assert.match(read('components/shipping-note.tsx'), /const cents = useFreeDeliveryFrom\(useShopperArea\(defaultArea\)\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /const free = useFreeDeliveryAmount\(firstDeliveryArea\(theme\)\)/)
    // The rates endpoint is limited per visitor and checkout needs it: the drawer in every page's header asks only
    // while it is open, and answers are kept for a few minutes (a crawl of the store hit the limit before this).
    assert.match(read('components/store-nav-fixed.tsx'), /useFreeDeliveryFrom\(shopperArea, isCartOpen\)/)
    const helper = read('components/free-delivery.ts')
    assert.match(helper, /if \(area === null \|\| !enabled\) return/)
    assert.match(helper, /localStorage\.setItem\(`ecom-rate:\$\{key\}`/)
    // Like checkout, after the quantity-deal saving: $105 with 10% off is $94.50, not free from $100.
    assert.equal(freeDeliveryProgress(10000, 10500, 1050, null).remaining, 550)
    assert.match(read('components/aliexpress-cart.tsx'), /freeDeliveryProgress\(freeShippingThreshold, selectedSubtotal, dealSaving, couponEstimate\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /freeDeliveryProgress\(freeShippingThreshold, subtotal, dealSaving, useCouponEstimate/)
    assert.match(read('lib/pricing.ts'), /calculateShipping\(country: string, subtotalAfterDiscount: number/)
    // The rule mirrored: a matching zone's rate wins, the store-wide amount only when none matches.
    const pricing = read('lib/pricing.ts')
    assert.match(pricing, /if \(rate\.freeAbove !== null && subtotalAfterDiscount >= rate\.freeAbove\) return \{ total: 0/)
  })
})

describe('a saved discount code in the free-delivery estimate', () => {
  // Free above $100; a $110 cart. Checkout uses a code instead of the automatic discounts (quantity deals) and compares
  // the free-delivery amount with the subtotal after the code: with a 20% code that is $88, so delivery is charged.
  it('an accepted code decides the subtotal checkout compares, in place of the deal saving', () => {
    const withCode = freeDeliveryProgress(10000, 11000, 1100, { afterDiscounts: 8800, freeShipping: false })
    assert.deepEqual([withCode.free, withCode.remaining, withCode.progress], [false, 1200, 88])
    // A small code that takes less off than the deal did: the deal no longer counts, the code does.
    const smallCode = freeDeliveryProgress(10000, 10500, 1050, { afterDiscounts: 10000, freeShipping: false })
    assert.deepEqual([smallCode.free, smallCode.remaining], [true, 0])
  })

  it('a free-delivery code makes delivery free whatever the amount, and says it is the code', () => {
    const free = freeDeliveryProgress(10000, 2000, 0, { afterDiscounts: 2000, freeShipping: true })
    assert.deepEqual([free.known, free.free, free.remaining, free.byCode], [true, true, 0, true])
    // Even when the store has no free-delivery amount.
    assert.equal(freeDeliveryProgress(null, 2000, 0, { afterDiscounts: 2000, freeShipping: true }).free, true)
  })

  it('without a code, or with one checkout would turn down, the deal saving counts as before', () => {
    for (const coupon of [null, { error: 'This coupon has expired' }]) {
      const p = freeDeliveryProgress(10000, 10500, 1050, coupon)
      assert.deepEqual([p.free, p.remaining, p.byCode], [false, 550, false])
    }
    assert.deepEqual(freeDeliveryProgress(null, 5000, 0, null).known, false)
    assert.equal(freeDeliveryProgress(10000, 0, 0, null).free, false)
  })

  it('reads checkout\'s quote: subtotal less every discount, the free-delivery flag, or the reason a code is refused', () => {
    assert.deepEqual(couponEstimateFromQuote({ subtotal: 11000, discount: 2200, freeShipping: false }), { afterDiscounts: 8800, freeShipping: false })
    assert.deepEqual(couponEstimateFromQuote({ subtotal: 3000, discount: 0, freeShipping: true }), { afterDiscounts: 3000, freeShipping: true })
    assert.deepEqual(couponEstimateFromQuote({ subtotal: 3000, discount: 0, couponError: 'Minimum order is required for this coupon' }), { error: 'Minimum order is required for this coupon' })
    assert.equal(couponEstimateFromQuote({ error: 'Too many requests' }), null)
  })

  it('the cart page and drawer use it; the quote is only asked while a code is saved, and the drawer only when open', () => {
    const hook = read('components/free-delivery.ts')
    assert.match(hook, /if \(!code \|\| !signature \|\| area === null \|\| !enabled\) return/)
    assert.match(hook, /fetch\('\/api\/checkout\/quote'/)
    const cart = read('components/aliexpress-cart.tsx')
    assert.match(cart, /useCouponEstimate\(selectedItems, shopperArea\)/)
    assert.match(cart, /freeDeliveryProgress\(freeShippingThreshold, selectedSubtotal, dealSaving, couponEstimate\)/)
    assert.match(cart, /window\.dispatchEvent\(new Event\(COUPON_EVENT\)\)/)
    assert.match(cart, /<span>\{estimate\.delivery === 0 \? t\('Free'\) : estimate\.delivery !== null \? money\(estimate\.delivery\) : t\('Calculated at checkout'\)\}<\/span>/)
    assert.match(cart, /couponProblem && <p className="aliCouponNote" role="status">/)
    assert.match(read('components/store-nav-fixed.tsx'), /useCouponEstimate\(items, shopperArea, isCartOpen\)/)
  })
})

describe('the other storefront design (not "market")', () => {
  // Browser-checked on that design: the cart's code box was squeezed to ~90px beside its button on phones, with 13px
  // text (iPhones zoom in on focus), because the phone rule only applied under body.mk. It now applies to both.
  it('the coupon row wraps on phones in every design, with a 16px field and full-width button', () => {
    const base = read('app/storefront-legacy.css')
    assert.ok(base.includes('@media(max-width:560px){.aliCouponRow{flex-wrap:wrap}.aliCouponRow input{flex:1 1 calc(100% - 34px);min-height:44px;font-size:16px}.aliCouponRow .focalButton{flex:1 1 100%;min-height:44px}}'))
    assert.doesNotMatch(read('app/storefront-market.css'), /body\.mk \.aliCouponRow/)
  })
  it('product-card labels are readable on their tinted pill (#5c5f62 on #ffecdf is 5.6:1; #6d7175 was 4.29:1)', () => {
    assert.ok(read('app/storefront-legacy.css').includes('.focalEyebrow{font-size:10px!important;letter-spacing:.06em!important;font-weight:700!important;color:#5c5f62!important}'))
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
