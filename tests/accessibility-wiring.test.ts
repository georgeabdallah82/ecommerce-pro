import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// What the accessibility round (docs/accessibility-2026-12.md) put in place. The behaviour itself is checked in a
// real browser by scripts/e2e/accessibility.mjs in the PostgreSQL staging check; these keep the wiring from being lost.
const read = (p: string) => readFileSync(p, 'utf8')

describe('storefront pop-ups keep keyboard focus', () => {
  it('the phone menu, the cart drawer and the filter sheet use the shared focus hook', () => {
    assert.match(read('components/market-chrome.tsx'), /useDialogFocus\(open, panelRef\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /useDialogFocus\(isCartOpen, cartPanelRef\)/)
    assert.match(read('components/store-nav-fixed.tsx'), /<aside ref=\{cartPanelRef\} className="focalCartDrawer" onClick=\{e => e\.stopPropagation\(\)\} role="dialog" aria-modal="true"/)
    assert.match(read('components/aliexpress-shop.tsx'), /useDialogFocus\(sheetOpen, sheetRef\)/)
  })
  it('the phone menu remembers its button before its own effect moves focus into the panel', () => {
    const src = read('components/market-chrome.tsx')
    assert.ok(src.indexOf('useDialogFocus(open, panelRef)') < src.indexOf('panelRef.current?.focus()'))
  })
  it('the hook moves focus in, keeps Tab inside and gives focus back', () => {
    const hook = read('components/use-dialog-focus.ts')
    assert.match(hook, /\(focusableIn\(panel\)\[0\] \|\| panel\)\.focus/)
    assert.match(hook, /e\.key !== 'Tab'/)
    assert.match(hook, /opener\.focus\(/)
  })
})

describe('names and labels', () => {
  it('the review stars are one radio group with arrow keys, following the reading direction', () => {
    const form = read('app/review/[orderNumber]/form.tsx')
    assert.match(form, /role="radiogroup"/)
    assert.match(form, /tabIndex=\{n === \(rating \|\| 1\) \? 0 : -1\}/)
    assert.match(form, /ArrowRight: rtl \? -1 : 1/)
  })
  it('the push campaign fields are linked to their labels', () => {
    const src = read('components/push-campaign-admin.tsx')
    for (const id of ['push-title', 'push-body', 'push-url']) {
      assert.match(src, new RegExp(`htmlFor="${id}"`))
      assert.match(src, new RegExp(`id="${id}"`))
    }
  })
  it('icon-only and unlabeled controls found by axe have names', () => {
    assert.match(read('components/media-admin-pro.tsx'), /aria-label="Grid view" aria-pressed/)
    assert.match(read('components/media-admin-pro.tsx'), /aria-label="List view" aria-pressed/)
    assert.match(read('components/draft-orders-admin.tsx'), /aria-label="Filter by status"/)
    assert.match(read('components/analytics-admin.tsx'), /aria-label="Compare with"/)
    assert.match(read('components/returns-admin.tsx'), /onClick=\{closeReceive\} aria-label="Close"/)
  })
  it('admin tables that scroll sideways can be reached by keyboard and are named', () => {
    const files = ['components/admin-products-list.tsx', 'components/customers-admin.tsx', 'components/draft-orders-admin.tsx', 'components/returns-admin.tsx', 'components/purchase-orders-list.tsx', 'components/inventory-transfers-list.tsx', 'components/order-edits-list.tsx', 'components/metafields-admin.tsx', 'app/admin/page.tsx']
    for (const file of files) {
      const wraps = read(file).match(/<div className=\{[^}]*tableWrap[^}]*\}[^>]*>/g) || []
      assert.ok(wraps.length > 0, file)
      for (const tag of wraps) assert.match(tag, /tabIndex=\{0\} role="region" aria-label="[^"]+"/, `${file}: ${tag}`)
    }
  })
  it('admin action columns have a hidden header instead of an empty one', () => {
    for (const file of ['components/whatsapp-list.tsx', 'components/draft-order-form.tsx', 'components/order-edit-form.tsx', 'components/media-admin-pro.tsx', 'components/reviews-admin-shopify.tsx', 'components/metafields-admin.tsx', 'components/wholesale-inquiries-admin.tsx']) {
      const src = read(file)
      assert.doesNotMatch(src, /<th ?\/>|<th><\/th>/, file)
      assert.match(src, /<th><span className=\{\w+\.srOnly\}>Actions<\/span><\/th>/, file)
    }
  })
})

describe('contrast and CI', () => {
  it('the small grey counts on the beige background pass 4.5:1', () => {
    const css = read('app/storefront-brand.css')
    assert.match(css, /\.cartPage \.cartHeaderCount \{[^}]*color: #646b78; \}/)
    assert.match(css, /\.aliShopPage \.aliResultCount \{[^}]*color: #646b78; \}/)
  })
  it('on phones the theme/navigation Publish bar sits above the admin tab bar instead of covering it', () => {
    const css = read('components/admin-theme-publish-bar.module.css')
    assert.match(css, /@media \(max-width: 900px\) \{\n  \.bar \{ bottom: calc\(var\(--admin-tabbar-h, 64px\) \+ env\(safe-area-inset-bottom\) \+ 12px\); \}/)
  })
  it('the staging check runs the browser accessibility test before deploys', () => {
    const wf = read('.github/workflows/postgres-staging.yml')
    assert.match(wf, /playwright-core@1 axe-core@4\.10\.3/)
    assert.match(wf, /- name: Accessibility test \(browser\)[\s\S]*?node scripts\/e2e\/accessibility\.mjs/)
  })
})
