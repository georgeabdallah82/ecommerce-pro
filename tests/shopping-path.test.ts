import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'

const read = (p: string) => readFileSync(p, 'utf8')

describe('slim phone header while scrolling', () => {
  it('clips the search row and shows a search button instead', () => {
    const brand = read('app/storefront-brand.css')
    const tucked = '.focalNav.mkHeader.focalNavTucked:not(.mkHeaderProduct, .mkHeaderCheckout):not(:focus-within)'
    assert.ok(brand.includes(`${tucked} .aliNavSearchIconMobile { display: inline-flex !important; }`))
    assert.ok(brand.includes(`${tucked} .aliNavSearchWrap { opacity: 0; visibility: hidden;`))
    assert.ok(read('app/storefront-uplift.css').includes(`${tucked} { clip-path: inset(0 0 var(--mk-tuck-cut, 0px) 0); }`))
  })
  it('measures the search row before tucking', () => {
    const scroll = read('components/store-nav-scroll.tsx')
    assert.ok(scroll.includes("nav.style.setProperty('--mk-tuck-cut'"))
    assert.ok(scroll.includes("nav.querySelector<HTMLElement>('.aliNavSearchWrap')"))
  })
})

describe('added to cart bar', () => {
  const provider = read('components/cart-provider.tsx')
  it('adding no longer opens the cart drawer', () => {
    const add = provider.slice(provider.indexOf('addItem: (item: CartItem, announce = true'), provider.indexOf('updateQty: (key, qty)'))
    assert.ok(!add.includes('setIsOpen(true)'))
    assert.ok(add.includes('setLastAdded'))
  })
  it('opening the cart clears the bar', () => {
    assert.match(provider, /const openCart = \(\) => \{ setLastAdded\(null\); setIsOpen\(true\) \}/)
  })
  it('the nav shows the bar while the drawer is closed, with View cart', () => {
    assert.ok(read('components/store-nav-fixed.tsx').includes('{!isCartOpen && <CartAddedBar />}'))
    const bar = read('components/cart-added-bar.tsx')
    assert.ok(bar.includes("t('View cart')"))
    assert.ok(bar.includes('role="status"'))
    assert.ok(bar.includes('onClick={openCart}'))
  })
  it('Frequently bought together makes one notice for all its lines', () => {
    assert.ok(read('components/bought-together.tsx').includes('all.forEach(line => addItem(line))'))
  })
})

describe('shopping path fixes', () => {
  it('after ordering, Arabic shoppers stay on Arabic addresses', () => {
    assert.ok(read('app/checkout/page.tsx').includes('router.push(localePath(successUrl, lang))'))
    assert.match(read('app/orders/lookup/form.tsx'), /router\.push\(localePath\(`\/account\/orders\/.*, lang\)\)/)
    for (const f of ['components/order-again-button.tsx', 'components/refill-button.tsx']) assert.ok(read(f).includes("router.push(localePath('/cart', lang))"))
    assert.ok(read('components/aliexpress-product.tsx').includes("router.push(localePath('/checkout', lang))"))
  })
  it('the order page says Delivery and gives a readable date', () => {
    const page = read('app/account/orders/[orderNumber]/page.tsx')
    assert.ok(page.includes("<span>{tr('Delivery')}</span><strong>{money(order.shippingTotal"))
    assert.ok(!page.includes("tr('Shipping')"))
    assert.ok(page.includes("dateStyle:'medium',timeStyle:'short'"))
    assert.ok(page.includes('<bdi dir="ltr">#{order.orderNumber}</bdi>'))
  })
  it('the WhatsApp button stays off the confirmation and off price lines', () => {
    const chrome = read('components/market-chrome.tsx')
    assert.ok(chrome.includes("if (pathname.startsWith('/order/success')) return null"))
    assert.ok(chrome.includes(".summaryLine, [data-wa-clear]'"))
  })
  it('cart page: one heading line, readable free-delivery note, select all only for two lines or more', () => {
    const cart = read('components/aliexpress-cart.tsx')
    assert.ok(!cart.includes("t('Ready to checkout?')"))
    assert.ok(cart.includes('<span className="cartHeaderCount">'))
    assert.ok(cart.includes("aliShippingBanner${remainingForFreeShipping > 0 ? '' : ' isFree'}"))
    assert.ok(cart.includes('{items.length > 1 && <div className="cartItemsHead">'))
    const css = read('app/storefront-brand.css')
    assert.ok(css.includes('html body.mk .aliShippingBanner { background: #fff1e6 !important;'))
    assert.ok(css.includes('html body .focalCartHeadBadge { color: #121212 !important;'))
  })
  it('shop page on phones: Filter and Sort on one row, filters in a sheet', () => {
    const shop = read('components/aliexpress-shop.tsx')
    assert.ok(shop.includes('className={`aliSheetToggle'))
    assert.ok(shop.includes('role="dialog" aria-modal="true"'))
    assert.ok(shop.includes('{priceForm(false)}'))
    assert.ok(shop.includes("t('Show {count}'"))
    assert.ok(read('app/storefront-brand.css').includes('html body.mk .aliShopMain > .listingFilters { display: none !important; }'))
  })
  it('product page: solid tick for this item, every photo counted, one-line breadcrumb', () => {
    assert.ok(read('components/bought-together.module.css').includes('.locked { opacity: 1;'))
    const pdp = read('components/aliexpress-product.tsx')
    assert.ok(pdp.includes('const swipeCount = gallery.length'))
    assert.ok(!pdp.includes('gallery.slice(0, 8)'))
    assert.ok(read('app/storefront-brand.css').includes('.aliBreadcrumbs > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis;'))
  })
})
