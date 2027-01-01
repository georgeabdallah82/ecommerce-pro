import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { translate } from '@/lib/i18n'

// UI round (docs/ui-round-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')
const css = read('app/storefront-brand.css')

test('Arabic: the shop-first homepage texts are translated', () => {
  for (const text of [
    'Cash on delivery · Beirut 2–3 days, other regions 3–5 days.', 'Browse categories', 'Marked down from their usual price',
    'Order here or on WhatsApp', 'Pick your products and send your order in a minute.', 'We confirm on WhatsApp',
    'We message you to confirm the order and the delivery day.', 'Pay cash at the door',
    'Beirut 2–3 days, other regions 3–5 days. You pay when it arrives.', 'Hi, I would like to order:',
  ]) assert.notEqual(translate('ar', text), text, text)
})

test('one floating bubble on phones: the assistant opens from the menu; on computers boxes sit above it', () => {
  const widget = read('components/assistant-widget.tsx')
  assert.match(widget, /export const ASSISTANT_OPEN_EVENT = 'assistant:open'/)
  assert.match(widget, /window\.addEventListener\(ASSISTANT_OPEN_EVENT, openIt\)/)
  assert.match(widget, /assistantDock`\} data-side=\{side\}/)
  assert.match(read('components/assistant-widget.module.css'), /@media \(max-width: 759px\) \{[\s\S]*?\.launcher \{ display: none; \}/)
  assert.match(read('components/market-chrome.tsx'), /window\.dispatchEvent\(new Event\('assistant:open'\)\)/)
  assert.match(css, /html body:has\(\.assistantDock\[data-side="left"\]\) :is\(\.cookieBanner, \.pushOptInBox\) \{ bottom: calc\(92px/)
})

test('phones: up to four categories side by side; hero at most 400 px; no gap under the hero', () => {
  assert.match(css, /\.aliCategoryRow:not\(:has\(> \.aliCategoryItem:nth-child\(5\)\)\) \{ display: grid !important; grid-auto-flow: column !important;/)
  assert.match(css, /\.mkHero-full \.mkHeroFrame \{ height: min\(var\(--mk-hero-hm, 460px\), 400px\) !important; \}/)
  assert.match(css, /html body\.mk \.mkHero \+ \.aliCategoryStrip \{ margin-top: 0 !important; \}/)
})

test('calmer cards and headings; cart drawer suggestions match the cards and hold their place while loading', () => {
  assert.match(read('lib/theme-defaults.ts'), /productCardMarket:\{deliveryText:'',showAddToCart:true\}/)
  assert.match(css, /\.focalStorefront > \*:has\(\.mkHead h2\) ~ \* \.mkHead h2::before \{ display: none !important; \}/)
  const drawer = read('components/cart-suggestions.module.css')
  // Storefront redesign (docs/storefront-redesign-2027-01.md): an ink outline on the market storefront, the red button elsewhere.
  assert.match(drawer, /\.add \{[\s\S]*?background: var\(--yh-paper, var\(--store-primary, #d7261e\)\);\n\s+color: var\(--yh-ink, #fff\);/)
  assert.match(drawer, /min-height: calc\(2 \* 1\.3em\);/)
  assert.match(read('components/cart-suggestions.tsx'), /if \(!products\.length && loading\) return \(/)
})

test('menus and search suggestions leave out empty categories', () => {
  assert.match(read('components/market-chrome.tsx'), /\.then\(d => \(d\.collections \|\| \[\]\)\.filter\(\(c: MenuCollection\) => Number\(c\.count \|\| 0\) > 0\)\)/)
})
