import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Homepage polish (docs/homepage-polish-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')
const css = read('app/storefront-brand.css')

test('product cards: equal height, two-line names, Add to cart pinned to the bottom so a row lines up', () => {
  assert.match(css, /html body\.mk \.mkCard \{ display: flex !important; flex-direction: column; \}/)
  assert.match(css, /html body\.mk \.mkCardBody \{ flex: 1; display: flex !important; flex-direction: column;/)
  assert.match(css, /html body\.mk \.mkCard h3 \{ min-height: calc\(2 \* 1\.35em\) !important; \}/)
  assert.match(css, /html body\.mk \.mkCardBody > \.mkCardNote \{ margin-top: auto;/)
  assert.match(css, /html body\.mk \.mkCardBody > :not\(\.mkCardNote\) \+ \.mkCardAdd \{ margin-top: auto !important; \}/)
})

test('how ordering works: one panel, button beside the heading on computers and under the steps on phones', () => {
  const market = read('components/market-sections.tsx')
  assert.match(market, /<div className="mkStepsPanel">[\s\S]*<div className="mkStepsHead">[\s\S]*<ol className="mkStepList">[\s\S]*className="mkStepsWhatsapp"/)
  assert.match(css, /grid-template-areas: "head button" "steps steps"/)
  assert.match(css, /grid-template-areas: "head" "steps" "button"/)
  // Solid delivery green with white text (5:1), not an outline.
  assert.match(css, /html body\.mk \.mkStepsWhatsapp \{[\s\S]*?background: #15803d; color: #fff !important;/)
})

test('trust strip: one column per item, icon beside the text on phones, hover only with a mouse', () => {
  assert.match(read('components/storefront-sections.tsx'), /className="aliContainer aliTrustRow" style=\{\{\['--trust-cols' as any\]:Math\.min\(items\.length,4\)\}\}/)
  assert.match(css, /grid-template-columns: repeat\(var\(--trust-cols, 3\), minmax\(0, 1fr\)\) !important;/)
  assert.match(css, /html body\.mk \.aliTrustRow > \.aliTrustItem \{ display: grid !important; grid-template-columns: 44px minmax\(0, 1fr\) !important;/)
  assert.match(css, /@media \(hover: hover\) \{ html body\.mk a\.aliTrustLink:hover/)
})

test('footer: contact in the brand column, no separate red band, number written the Lebanese way', () => {
  const footer = read('components/footer.tsx')
  assert.doesNotMatch(footer, /Need help with your order/)
  assert.match(footer, /`\+961 \$\{digits\.slice\(3, 5\)\} \$\{digits\.slice\(5, 8\)\} \$\{digits\.slice\(8\)\}`/)
  assert.match(footer, /\{ title: markT\('Help'\), links: \[\{ href: '\/orders\/lookup'/)
  assert.match(footer, /t\('Beirut 2–3 days · other regions 3–5 days'\)/)
  assert.match(css, /html body\.mk \.focalFooterContact \.focalFooterWhatsapp \{[\s\S]*?min-height: 44px;/)
})

test('Add to cart: solid red with a bag icon, lifts on hover, pops green when added, still with reduced motion', () => {
  assert.match(read('components/storefront-sections.tsx'), /<ShoppingBag size=\{16\} className="mkCardAddIcon" aria-hidden="true"\/> \{hasOptions\?t\('Choose options'\):t\('Add to cart'\)\}/)
  assert.match(css, /html body\.mk \.mkCardAdd\.done \{[^}]*animation: mkAddedPop/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  html body\.mk \.mkCardAdd, html body\.mk \.mkCardAdd \.mkCardAddIcon \{ animation: none !important;/)
})
