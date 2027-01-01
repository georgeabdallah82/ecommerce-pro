import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fontCssStack, marketDisplayFace } from '@/lib/font-options'

// The Yalla Haul brand guidelines applied to the store (docs/brand-phase1-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')

test('discount badges are haul-orange with ink text; phone card buttons are outlined', () => {
  const css = read('app/storefront-brand.css')
  assert.match(css, /\.mkCardBadge,[\s\S]*background: var\(--store-accent, #ff7a1a\) !important;\s*color: #121212 !important;/)
  // Card buttons are solid red buy buttons on every screen since the homepage polish (docs/homepage-polish-2026-12.md).
  assert.match(css, /html body\.mk \.mkCardAdd:not\(\.done\):not\(\.soldOut\):not\(:disabled\) \{\n  background: var\(--br-red, #d7261e\) !important; color: #fff !important;/)
  assert.match(read('app/layout.tsx'), /import '\.\/storefront-whatsapp\.css'\nimport '\.\/storefront-brand\.css'/)
  assert.doesNotMatch(read('app/storefront-legacy.css'), /15, ?139, ?114/)
})

test('one delivery promise: checkout uses a rate\'s day count only when the store has no area times', () => {
  // Round 3 shows the area's time as dates first (docs/brand-round3-2026-12.md); the rule below is unchanged.
  assert.match(read('app/checkout/page.tsx'), /\|\| areaEta \|\| \(areas\.some\(a => a\.eta\) \? '' : rate\.estimatedDays/)
  assert.match(read('lib/theme-defaults.ts'), /areas:'Beirut \| 2–3 days\\nMetn \| 3–5 days/)
})

test('brand wording: sentence case, delivery not shipping, no gradient on the delivery bar', () => {
  const nav = read('components/store-nav-fixed.tsx')
  assert.doesNotMatch(nav, /Proceed to Checkout|View Full Cart|Shopping Cart'|unlock free shipping|Taxes and shipping/)
  assert.match(nav, /\.focalShippingBar\{height:100%;border-radius:999px;background:var\(--focal-primary\);/)
  const pdp = read('components/aliexpress-product.tsx')
  assert.doesNotMatch(pdp, /t\('Add to Cart'\)|t\('Buy Now'\)/)
})

test('reviews: one line while there are none; WhatsApp support beside Add to cart', () => {
  assert.match(read('components/aliexpress-product.tsx'), /reviewEligibility === 'guest' && reviews\.length === 0 && <p className="aliReviewNone">/)
  assert.match(read('components/delivery-promise.tsx'), /\{t\('WhatsApp support'\)\}/)
})

test('type: Bricolage headlines over DM Sans by default (storefront redesign, January 2027), IBM Plex Sans Arabic behind every stack', () => {
  assert.equal(marketDisplayFace(undefined), `var(--font-bricolage), ${fontCssStack('dmSans')}`)
  assert.match(fontCssStack('dmSans'), /^var\(--font-dm-sans\), var\(--font-plex-arabic\),/)
  assert.match(read('lib/fonts.ts'), /IBM_Plex_Sans_Arabic\(\{ subsets: \['arabic'\]/)
})
