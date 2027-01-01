import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Store refresh (docs/storefront-refresh-2026-12.md): the Home, Product and Cart look from the design canvas,
// and the trim of styles nothing used.
const read = (p: string) => readFileSync(p, 'utf8')

describe('store refresh', () => {
  it('loads the refresh stylesheet after the brand one it builds on (the redesign foundation comes last)', () => {
    const layout = read('app/layout.tsx')
    const imports = [...layout.matchAll(/^import '\.\/([\w-]+\.css)'/gm)].map(m => m[1])
    assert.equal(imports.at(-2), 'storefront-refresh.css')
    assert.equal(imports.at(-3), 'storefront-brand.css')
  })

  it('puts up to two offer tiles beside the banner on computers, only when they follow it', () => {
    const css = read('app/storefront-refresh.css')
    assert.match(css, /@media \(min-width: 1024px\) \{\n  html body\.mk \.focalStorefront:has\(> \.mkHero-full \+ \.mkOffersSec \.mkOffers-1, > \.mkHero-full \+ \.mkOffersSec \.mkOffers-2\) \{/)
    assert.match(css, /> \.mkHero-full \+ \.mkOffersSec:has\(\.mkOffers-1, \.mkOffers-2\) \{ grid-column: 3;/)
    assert.ok(css.includes('grid-column: 3; padding: 20px 0 0; padding-inline-start: 16px;'), 'the gap sits between banner and tiles in Arabic too')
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

describe('home sections', () => {
  const css = read('app/storefront-refresh.css')
  it('headings drop the coloured bars and the shop-all link is ink', () => {
    assert.match(css, /html body\.mk \.mkHead h2::before, html body\.mk \.mkStripHead h2::before \{ display: none !important;/)
    assert.match(css, /html body\.mk \.mkLink \{ color: #121212 !important; text-decoration: underline !important;/)
  })
  it('departments are round pictures on the page background, outranking the older card rules', () => {
    assert.match(css, /html body\.mk \.aliCategoryStrip\.aliCategoryStrip \{ background: transparent !important;/)
    assert.match(css, /\.aliCategoryRow\.aliCategoryRow > \.aliCategoryItem \.aliCategoryIcon \{\n  width: 84px !important; height: 84px !important; border-radius: 50% !important;/)
  })
  it('the deals switch marks the chosen tab with a dark pill, and promises sit on one white card', () => {
    assert.match(css, /\.mkTabs button\[aria-selected="true"\] \{ background: #121212 !important;/)
    assert.match(css, /\.aliTrustStrip \.aliContainer\.aliTrustRow \{ background: #fff !important; border: 1px solid #ece9e3 !important; border-radius: 20px !important;/)
  })
})

describe('the Arabic dictionary stays off English pages', () => {
  // lib/i18n-ar.ts is about 100 KB (29 KB gzip); it used to ride in a script every shopper downloaded.
  it('the browser-side helper does not import it', () => {
    assert.doesNotMatch(read('lib/i18n-shared.ts'), /^import .*i18n-ar/m)
    assert.match(read('components/lang-provider.tsx'), /from '@\/lib\/i18n-shared'/)
  })

  it('the layout hands it over only for an Arabic page', () => {
    assert.ok(read('app/layout.tsx').includes("<LangProvider lang={lang} dict={lang === 'ar' ? AR : undefined}"))
  })

  it('no store component in the browser imports the full lib/i18n', () => {
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs')
    const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
      const path = `${dir}/${name}`
      return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : []
    })
    // The theme editor (admin only) may: it previews the Arabic store.
    const allowed = new Set(['components/theme-preview-frame.tsx', 'components/theme-section-inspector.tsx'])
    const offenders = [...walk('components'), ...walk('app')]
      .filter(f => !allowed.has(f) && /^['"]use client['"]/.test(read(f)) && /from '@\/lib\/i18n'/.test(read(f)))
    assert.deepEqual(offenders, [])
  })

  it('translateWith falls back to English without a dictionary', async () => {
    const { translateWith } = await import('../lib/i18n-shared')
    assert.equal(translateWith(undefined, 'ar', 'Add {n} more', { n: 2 }), 'Add 2 more')
    assert.equal(translateWith({ 'Add to cart': 'أضف إلى السلة' }, 'ar', 'Add to cart'), 'أضف إلى السلة')
    assert.equal(translateWith({ 'Add to cart': 'أضف إلى السلة' }, 'en', 'Add to cart'), 'Add to cart')
  })
})

describe('sold count in Arabic', () => {
  it('"23+ sold" and "1.2k+ sold" go through t() and have Arabic', async () => {
    const { translate } = await import('../lib/i18n')
    assert.equal(translate('ar', '{n}+ sold', { n: 23 }), 'بيع منه +23')
    assert.equal(translate('ar', '{n}k+ sold', { n: '1.2' }), 'بيع منه +1.2 ألف')
    assert.equal(translate('en', '{n}+ sold', { n: 23 }), '23+ sold')
    const sections = read('components/storefront-sections.tsx')
    assert.ok(sections.includes("return t('{n}+ sold',{n});"))
    assert.ok(read('components/aliexpress-product.tsx').includes('formatSold(Number(product.soldCount), t)'))
  })
})
