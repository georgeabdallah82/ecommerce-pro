import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { marketDisplayFace, fontCssStack } from '@/lib/font-options'

// Phase 2 of the storefront redesign: the foundation of "The printed neighbourhood store" (docs/storefront-redesign-2027-01.md).
const read = (path: string) => readFileSync(path, 'utf8')
const css = read('app/storefront-print.css')

describe('storefront redesign foundation', () => {
  it('loads last, after the refresh layer', () => {
    const imports = [...read('app/layout.tsx').matchAll(/^import '\.\/([\w-]+\.css)'/gm)].map(m => m[1])
    assert.equal(imports.at(-1), 'storefront-print.css')
  })
  it('defines the direction tokens: paper, stone, ink, muted, line, the theme red and 8px corners', () => {
    for (const token of ['--yh-paper: #f6f4f0', '--yh-stone: #ece8e1', '--yh-ink: #121212', '--yh-muted: #5f5a54', '--yh-line: #e2ddd5', '--yh-red: var(--store-primary, #d7261e)', '--yh-r: 8px']) {
      assert.ok(css.includes(token), token)
    }
  })
  it('points the market layer and the theme radii at the tokens', () => {
    for (const rule of ['--mk-page: var(--yh-paper)', '--mk-line: var(--yh-line)', '--mk-radius: var(--yh-r)', '--store-card-radius: var(--yh-r) !important', '--store-button-radius: var(--yh-r) !important']) {
      assert.ok(css.includes(rule), rule)
    }
  })
  it('sets headlines in the display face, heavy and tight', () => {
    assert.match(css, /font-family: var\(--yh-display\) !important; font-weight: 800 !important; letter-spacing: -\.03em !important/)
    assert.equal(marketDisplayFace('dmSans'), `var(--font-bricolage), ${fontCssStack('dmSans')}`)
    assert.equal(marketDisplayFace('libreCaslonText'), fontCssStack('libreCaslonText'))
  })
  it('keeps red for the main action only: search, tabs and chips are ink', () => {
    assert.match(css, /\.aliNavSearchSubmit \{ border-radius: 6px !important; background: var\(--yh-ink\) !important;/)
    assert.match(css, /\.mkTabs button\[aria-selected="true"\] \{ background: var\(--yh-ink\) !important;/)
    assert.match(css, /\.aliCategoryList a\.active \{ background: var\(--yh-ink\) !important;/)
    assert.match(css, /:is\(\.mkBtnPrimary, \.focalButton\.primary, \.aliBuyRow \.aliAddToCart\) \{\n\s+background: var\(--yh-red\) !important;/)
  })
  it('muted text passes contrast on paper (4.5:1 or better)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
    assert.ok(ratio('#5f5a54', '#f6f4f0') >= 4.5)
    assert.ok(ratio('#b81f18', '#fde8e7') >= 4.5)
    assert.ok(ratio('#5f5a54', '#ece8e1') >= 4.5)
  })
  it('phase 3, home: the hero headline sits on paper beside (or over, on phones) its photo tile, with no shade', () => {
    assert.match(css, /\.mkHero-full\.mkHero \.mkSlideShade \{ display: none !important; \}/)
    assert.match(css, /\.mkHero-full\.mkHero \.mkSlidePic \{\n\s+position: relative !important; inset: auto !important; display: block !important; order: 2;/)
    assert.match(css, /\.mkHero-full\.mkHero \.mkSlideCopy :is\(h1, h2\) \{\n\s+color: var\(--yh-ink\) !important;/)
    assert.match(css, /\.mkSlide \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.05fr\); gap: 32px; align-items: stretch; align-content: stretch;/)
  })
  it('phase 3, home: offer and spotlight words on a paper label, departments as square stone tiles, promises as a ruled line', () => {
    assert.match(css, /html body\.mk \.mkOffer \.mkOfferText \{\n\s+inset: auto auto 12px 12px !important;[^}]*background: var\(--yh-paper\) !important;/)
    assert.match(css, /html body\.mk \.mkSpotBanner \.mkSpotText \{\n[^}]*background: var\(--yh-paper\) !important;/)
    assert.match(css, /\.aliCategoryItem \.aliCategoryIcon \{ border-radius: var\(--yh-r\) !important; background: var\(--yh-stone\) !important;/)
    assert.match(css, /\.aliTrustRow \{\n\s+background: transparent !important; border: 0 !important; border-block: 1px solid var\(--yh-ink\) !important;/)
  })
  it('phase 3, home: no gradients anywhere in the redesign layer', () => {
    assert.doesNotMatch(css, /gradient\(/)
  })
  it('phase 4, header: a text logo gets the speed-lines mark; the delivery area, departments and menus are ink, not red', () => {
    assert.match(css, /\.focalLogo:not\(:has\(img\)\)::before \{/)
    assert.match(css, /\.mkDeliveryChip select \{\n\s+color: var\(--yh-ink\) !important; background-color: transparent !important;/)
    assert.match(css, /\.mkCats \.mkCatsAll \{\n\s+background: transparent !important; color: var\(--yh-ink\) !important;/)
    assert.match(css, /\.mkMenuHead, html body\.mk \.mkMenuHead\.light \{ background: var\(--yh-paper\) !important;/)
    assert.match(css, /\.mkTileGlyph \{ background: var\(--yh-stone\) !important;/)
  })
  it('phase 4, footer: the newsletter button is paper on ink; red is kept for buying', () => {
    assert.match(css, /\.focalFooterNewsletterForm button \{ background: var\(--yh-paper\) !important; color: var\(--yh-ink\) !important;/)
  })
  it('phase 5, product page: big display price, facts as ruled rows with ink icons, plain section titles', () => {
    assert.match(css, /\.aliProductPrice strong \{ font-family: var\(--yh-display\) !important; font-weight: 800 !important;/)
    assert.match(css, /\.pdpPromise \{ border: 0 !important; border-block: 1px solid var\(--yh-line\) !important;/)
    assert.match(css, /\.pdpPromise svg \{[^}]*background: transparent !important; color: var\(--yh-ink\) !important;/)
    assert.match(css, /:is\(\.aliSectionHead h2, \.aliReviewsSection > h2, \.aliQuestions > h2\)::before \{ display: none !important; \}/)
  })
  it('phase 5, frequently bought together: paper panel, stone pictures, ink ticks and button', () => {
    const fbt = read('components/bought-together.module.css')
    assert.match(fbt, /background: var\(--yh-paper, var\(--store-surface, #fff\)\);/)
    assert.match(fbt, /background: var\(--yh-stone, var\(--store-bg, #f6f6f4\)\);/)
    assert.equal((fbt.match(/background: var\(--yh-ink, var\(--store-primary, #d7261e\)\);/g) || []).length, 2)
  })
  it('phase 5, listings: ink filter chips, a ruled empty state, the collections index as stone tiles with no eyebrow label', () => {
    assert.match(css, /\.shopFilterChip \{ background: transparent !important; color: var\(--yh-ink\) !important;/)
    assert.match(css, /\.aliEmptyState\.shopEmpty \{ background: transparent !important; border: 1px solid var\(--yh-line\) !important;/)
    assert.match(css, /\.aliCollectionsPage \.focalCollectionMedia, html body\.mk \.aliCollectionsPage \.collectionArt \{\n\s+background: var\(--yh-stone\) !important;/)
    assert.doesNotMatch(read('components/aliexpress-collections.tsx'), /focalEyebrow/)
  })
  it('phase 6, cart: ruled panels, ink ticks, the checkout button carries the estimated total', () => {
    assert.match(css, /\.cartPage \.summaryUX \{ background: transparent !important; border: 1px solid var\(--yh-ink\) !important;/)
    assert.match(css, /\.aliCartRowCheckHit\.aliCartRowCheckHit:has\(input:checked\)::before \{ border-color: var\(--yh-ink\) !important;/)
    assert.match(read('components/aliexpress-cart.tsx'), /t\('Checkout · \{total\}', \{ total: money\(estimate\.total\) \}\)/)
    assert.match(read('lib/i18n-ar.ts'), /"Checkout · \{total\}": "إتمام الطلب · \{total\}"/)
  })
  it('phase 6, checkout and drawer: the modules read the tokens; the chosen option is ink; red is kept for Place order and Proceed to checkout', () => {
    const co = read('app/checkout/checkout.module.css')
    assert.match(co, /--co-select: var\(--yh-ink, var\(--co-primary\)\);/)
    assert.match(co, /\.choiceOn \{ border-color: var\(--co-select\);/)
    assert.match(co, /\.placeBtn \{[^}]*background: var\(--co-primary\);/)
    const sug = read('components/cart-suggestions.module.css')
    assert.match(sug, /background: var\(--yh-paper, var\(--store-primary, #d7261e\)\);/)
    assert.match(css, /\.focalCartDrawer \.focalShippingBar \{ background: var\(--yh-green\) !important; \}/)
  })
})
