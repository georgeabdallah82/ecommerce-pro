import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// The admin's map (lib/admin-areas.ts): areas across the top bar, each with its own sidebar; the three health pages
// are one "Health" entry. Nothing may become unreachable (tests/admin-areas.test.ts checks every page has a place).
// The page map only (the search actions after it point at pages with ?open=..., tested in tests/admin-areas.test.ts).
const full = readFileSync('lib/admin-areas.ts', 'utf8')
const layout = full.slice(0, full.indexOf('export type AdminAction'))
const hrefs = [...layout.matchAll(/href: '(\/admin[^']*)'/g)].map(m => m[1])
// Each area's overview is one page with the area in its address (app/admin/hub/[area]).
const pageFor = (href: string) => href.startsWith('/admin/hub/') ? 'app/admin/hub/[area]/page.tsx' : `app${href}/page.tsx`

describe('admin menu', () => {
  it('lists every address once and each one is a real page', () => {
    assert.equal(new Set(hrefs).size, hrefs.length)
    for (const href of hrefs) assert.ok(existsSync(pageFor(href)) || href === '/admin' && existsSync('app/admin/page.tsx'), `${href} has no page`)
  })
  it('keeps the everyday pages in their areas', () => {
    for (const [area, label] of [['sell', 'Orders'], ['stock', 'Products'], ['stock', 'Inventory'], ['customers', 'Customers'], ['marketing', 'Discounts'], ['money', 'Books'], ['settings', 'Health']]) {
      const start = layout.indexOf(`{ id: '${area}'`), end = layout.indexOf("{ id: '", start + 5)
      assert.ok(layout.slice(start, end === -1 ? undefined : end).includes(`label: '${label}'`), `${label} in ${area}`)
    }
  })
  it('keeps the launch checklist and website status inside the Health entry', () => {
    assert.match(layout, /label: 'Health'.*alsoActive: \['\/admin\/launch', '\/admin\/website-status'\]/)
    for (const page of ['system', 'launch', 'website-status']) assert.ok(existsSync(`app/admin/${page}/page.tsx`))
  })
  it('names the browser tab after the page, on every <title>, after clicks between pages too', () => {
    // After a click Next adds a second <title> (the store name) in front of the old one; the browser
    // shows the first, so the tab title must be applied to all of them and re-applied on head changes.
    const nav = readFileSync('components/admin-nav.tsx', 'utf8')
    assert.match(nav, /querySelectorAll\('title'\)/)
    assert.match(nav, /observer\.observe\(document\.head,/)
  })
})
