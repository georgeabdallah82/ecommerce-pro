import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LIST_PAGES, MAX_SAVED_VIEWS, cleanViewHref, filtersQuery, parseSavedViews, readFilters } from '@/lib/admin-saved-views'
import { ADMIN_AREAS, areaItems } from '@/lib/admin-areas'

// Saved views of list pages (lib/admin-saved-views.ts, docs/admin-saved-views-2026-12.md).
describe('saved views', () => {
  it('reads filters from the address, with defaults for missing or bad values', () => {
    assert.deepEqual(readFilters('/admin/orders', new URLSearchParams('view=prepare&q=%20Beirut%20')), { view: 'prepare', q: 'Beirut', day: '' })
    assert.deepEqual(readFilters('/admin/orders', { view: 'nonsense' }), { view: 'all', q: '', day: '' })
    assert.deepEqual(readFilters('/admin/inventory', { stock: 'LOW', location: '../x' }), { stock: 'LOW', location: 'ALL', q: '' })
    assert.equal(readFilters('/admin/orders', { q: 'x'.repeat(500) }).q.length, 80)
    assert.deepEqual(readFilters('/admin/unknown', { q: 'x' }), {})
  })

  it('puts only filters that differ from the defaults in the address, in a fixed order', () => {
    assert.equal(filtersQuery('/admin/orders', { view: 'all', q: '' }), '')
    assert.equal(filtersQuery('/admin/orders', { q: 'ali', view: 'action' }), 'view=action&q=ali')
    assert.equal(filtersQuery('/admin/payables', { tab: 'bills', bills: 'open' }), 'tab=bills')
  })

  it('keeps a saved address only for a known list page and its known filters', () => {
    assert.equal(cleanViewHref('/admin/orders?view=prepare&evil=1'), '/admin/orders?view=prepare')
    assert.equal(cleanViewHref('/admin/orders/?view=prepare'), '/admin/orders?view=prepare')
    assert.equal(cleanViewHref('/admin/orders'), null, 'no filters is just the page')
    assert.equal(cleanViewHref('/admin/users?q=a'), null)
    assert.equal(cleanViewHref('https://evil.example/admin/orders?view=prepare'), null)
    assert.equal(cleanViewHref('//evil.example/admin/orders?view=prepare'), null)
    assert.equal(cleanViewHref('/admin/../api/x?view=prepare'), null)
    assert.equal(cleanViewHref(42), null)
  })

  it('cleans what is stored: names, ids, duplicates and the limit', () => {
    const many = Array.from({ length: MAX_SAVED_VIEWS + 5 }, (_, i) => ({ id: `v${i}`, name: `View ${i}`, href: `/admin/orders?q=${i}` }))
    assert.equal(parseSavedViews(many).length, MAX_SAVED_VIEWS)
    assert.deepEqual(parseSavedViews(JSON.stringify([
      { id: 'a', name: '  To   prepare ', href: '/admin/orders?view=prepare' },
      { id: 'a', name: 'Duplicate id', href: '/admin/orders?view=done' },
      { id: 'b', name: '', href: '/admin/orders?view=done' },
      { id: 'c d', name: 'Bad id', href: '/admin/orders?view=done' },
      { id: 'e', name: 'Nowhere', href: '/admin/users?q=x' },
      'junk',
    ])), [{ id: 'a', name: 'To prepare', href: '/admin/orders?view=prepare' }])
    assert.deepEqual(parseSavedViews('not json'), [])
  })

  it('every list page exists, is in the menu, reads its filters and shows the bar', () => {
    const menu = new Set(ADMIN_AREAS.flatMap(areaItems).map(i => i.href))
    for (const page of LIST_PAGES) {
      const file = join('app', page.path, 'page.tsx')
      assert.ok(existsSync(file), `${page.path} has a page`)
      assert.ok(menu.has(page.path), `${page.path} is in the menu`)
      const src = readFileSync(file, 'utf8')
      assert.match(src, new RegExp(`readFilters\\('${page.path}'`), `${page.path} reads its filters`)
      assert.match(src, /filters=\{filters\}/, `${page.path} passes its filters`)
      const component = src.match(/from '@\/components\/([\w-]+)'/g)?.map(m => m.slice(19, -1)).find(name => readFileSync(join('components', `${name}.tsx`), 'utf8').includes(`<SavedViewsBar path="${page.path}"`))
      assert.ok(component, `${page.path} shows the saved views bar`)
    }
  })

  it('links from the area overviews to filtered lists are valid saved addresses', () => {
    const src = readFileSync('lib/admin-hubs.ts', 'utf8')
    const links = [...src.matchAll(/'(\/admin\/[\w/-]+\?[^']+)'/g)].map(m => m[1])
    assert.ok(links.length >= 5)
    for (const href of links) assert.equal(cleanViewHref(href), href, href)
  })
})
