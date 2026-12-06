import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { descriptionHtml } from '@/lib/sanitize-html'
import { brandFacets, inPriceRange, isOnSale, listingPriceCents, matchesListingFilters } from '@/lib/listing-filters'

// Brand round 2 (docs/brand-round2-2026-12.md): product page, listing filters, menu, cart and checkout.
const read = (path: string) => readFileSync(path, 'utf8')

test('plain-text descriptions: "Label: value" lines become a specs table, "- " lines a list', () => {
  const html = descriptionHtml('Keeps food fresh.\n\nMaterial: BPA-free plastic\nCapacity: 1.5 L\nColour: Clear\n\n- Dishwasher safe\n- Stacks <neatly>')
  assert.equal(html,
    '<p>Keeps food fresh.</p>'
    + '<table class="pdpSpecs"><tbody><tr><th>Material</th><td>BPA-free plastic</td></tr><tr><th>Capacity</th><td>1.5 L</td></tr><tr><th>Colour</th><td>Clear</td></tr></tbody></table>'
    + '<ul><li>Dishwasher safe</li><li>Stacks &lt;neatly&gt;</li></ul>')
})

test('one "Label: value" line and link lines stay ordinary text', () => {
  assert.equal(descriptionHtml('Note: handle with care'), '<p>Note: handle with care</p>')
  const html = descriptionHtml('Guide: https://example.com/a\nVideo: https://example.com/b')
  assert.doesNotMatch(html, /pdpSpecs/)
})

test('filters: on sale, in stock, brand and price follow the card rules', () => {
  assert.equal(isOnSale({ basePrice: 1000, compareAtPrice: 1500 }), true)
  assert.equal(isOnSale({ basePrice: 1000, compareAtPrice: 900 }), false)
  assert.equal(isOnSale({ basePrice: 1000, variants: [{ price: 800, compareAtPrice: 1000 }] }), true)
  assert.equal(matchesListingFilters({ soldOut: true }, { stock: 'in' }), false)
  assert.equal(matchesListingFilters({ brand: ' Tefal ' }, { brand: 'tefal' }), true)
  assert.equal(matchesListingFilters({ brand: 'Pyrex' }, { brand: 'Tefal' }), false)
  assert.deepEqual(brandFacets([{ brand: 'Tefal' }, { brand: 'tefal' }, { brand: 'Pyrex' }, { brand: '' }]), [{ name: 'Tefal', count: 2 }, { name: 'Pyrex', count: 1 }])
  assert.equal(listingPriceCents({ basePrice: 2000, variants: [{ price: 1500 }, { price: null }] }), 1500)
  assert.equal(inPriceRange(2500, { min: '10', max: '25' }), true)
  assert.equal(inPriceRange(2501, { min: '10', max: '25' }), false)
  assert.equal(inPriceRange(999, { min: '10' }), false)
})

test('the shop filters on the server and keeps every filter when sorting; collections filter in place', () => {
  const page = read('app/shop/page.tsx')
  assert.match(page, /visible\.filter\(p=>matchesListingFilters\(p,sp\)\)/)
  assert.match(page, /brands=\{brands\}/)
  const shop = read('components/aliexpress-shop.tsx')
  assert.match(shop, /\['collection', 'min', 'max', 'q', 'brand', 'stock', 'deal'\]/)
  assert.match(read('components/aliexpress-collection-detail.tsx'), /<ListingFilters value=\{filters\}[^>]*onChange=\{setFilters\}/)
})

test('product page: information table, "Delivery and returns", related-only suggestions', () => {
  const pdp = read('components/aliexpress-product.tsx')
  assert.match(pdp, /<table className="pdpSpecs">/)
  assert.match(pdp, /t\('Delivery and returns'\)/)
  assert.doesNotMatch(pdp, /Shipping & returns/)
  assert.match(read('app/product/[slug]/page.tsx'), /getBoughtTogether\(\[product\.id\], 2, \{ related: true \}\)/)
})

test('category menu opens on click or tap, not on hover', () => {
  const nav = read('components/market-chrome.tsx')
  const tabs = nav.slice(nav.indexOf('export function CategoryTabs'), nav.indexOf('export function MarketMenu'))
  assert.doesNotMatch(tabs, /onMouseEnter|onMouseLeave/)
  assert.match(tabs, /<button key=\{item\.id\} type="button"[\s\S]*aria-expanded=\{panel === item\.id\} aria-controls="mk-cats-panel" onClick=\{\(\) => toggle\(item\.id\)\}/)
  assert.match(tabs, /document\.addEventListener\('pointerdown', onDown\)/)
})

test('phones: checkout summary at the top; cart says delivery', () => {
  assert.match(read('app/checkout/checkout.module.css'), /@media \(max-width: 959px\) \{\s*\.head \{ order: -2; \}\s*\.summary \{ order: -1; \}/)
  const cart = read('components/aliexpress-cart.tsx')
  assert.doesNotMatch(cart, /t\('[^']*[Ss]hipping[^']*'/)
  assert.match(cart, /t\('Your cart'\)/)
})
