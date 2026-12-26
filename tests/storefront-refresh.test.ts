import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Store refresh (docs/storefront-refresh-2026-12.md): the Home, Product and Cart look from the design canvas,
// and the trim of styles nothing used.
const read = (p: string) => readFileSync(p, 'utf8')

describe('store refresh', () => {
  it('loads the refresh stylesheet last, after the brand one it builds on', () => {
    const layout = read('app/layout.tsx')
    const imports = [...layout.matchAll(/^import '\.\/([\w-]+\.css)'/gm)].map(m => m[1])
    assert.equal(imports.at(-1), 'storefront-refresh.css')
    assert.equal(imports.at(-2), 'storefront-brand.css')
  })

  it('puts up to two offer tiles beside the banner on computers, only when they follow it', () => {
    const css = read('app/storefront-refresh.css')
    assert.match(css, /@media \(min-width: 1024px\) \{\n  html body\.mk \.focalStorefront:has\(> \.mkHero-full \+ \.mkOffersSec \.mkOffers-1, > \.mkHero-full \+ \.mkOffersSec \.mkOffers-2\) \{/)
    assert.match(css, /> \.mkHero-full \+ \.mkOffersSec:has\(\.mkOffers-1, \.mkOffers-2\) \{ grid-column: 3;/)
  })

  it('cards use an outlined Add to cart that fills dark on hover', () => {
    const css = read('app/storefront-refresh.css')
    assert.match(css, /\.mkCardAdd:not\(\.done\):not\(\.soldOut\):not\(:disabled\) \{\n  background: #fff !important; color: #121212 !important; border: 1\.5px solid #121212 !important;/)
  })

  it('product page: the saving is shown as an amount and low stock reads red', () => {
    const page = read('components/aliexpress-product.tsx')
    assert.ok(page.includes(`<span className="aliProductDiscountPill">{t('Save {amount}', { amount: money(compareAt - shownPrice, theme.currency || 'USD') })}</span>`))
    assert.ok(page.includes("lowLeft ? { background: '#d7261e' }"))
    assert.match(read('app/storefront-refresh.css'), /html body\.mk \.focalStock\.isLow \{ color: #b81f18 !important;/)
  })

  it('cart: the free delivery note has a bar that fills as the order grows', () => {
    const cart = read('components/aliexpress-cart.tsx')
    assert.ok(cart.includes('<span className="aliShippingMeter" aria-hidden="true"><span style={{ width: `${delivery.progress}%` }} /></span>'))
    assert.match(read('app/storefront-refresh.css'), /\.aliShippingMeter > span \{ display: block; height: 100%;/)
  })

  it('the old theme editor styles stay out of the stylesheet every page downloads', () => {
    // About 58 KB of rules for the retired theme editor (themeCanvas, ts*, pv*) that no page used any more.
    const globals = read('app/globals.css')
    for (const gone of ['.themeCanvas', '.canvasSection', '.tsField', '.pvLiveHero']) assert.ok(!globals.includes(gone), gone)
  })
})
