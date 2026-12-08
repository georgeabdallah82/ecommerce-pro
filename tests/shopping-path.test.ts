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
