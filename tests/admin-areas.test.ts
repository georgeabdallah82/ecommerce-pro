import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ADMIN_ACTIONS, ADMIN_AREAS, HUB_AREAS, areaHref, areaItems, areaOrderFor, locate, parsePins, visibleActions, visibleAreas } from '@/lib/admin-areas'

// The admin's map (lib/admin-areas.ts, docs/admin-redesign-2026-12.md).
const pages = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const p = join(dir, name)
  if (statSync(p).isDirectory()) return pages(p)
  return name === 'page.tsx' ? [p.replace(/^app/, '').replace(/\/page\.tsx$/, '') || '/admin'] : []
})
const all = ADMIN_AREAS.flatMap(a => areaItems(a).map(i => ({ ...i, area: a.id })))

describe('admin areas', () => {
  it('every link goes to a real page, and each page is listed once', () => {
    for (const i of all) assert.ok(existsSync(join('app', i.overview ? '/admin/hub/[area]' : i.href, 'page.tsx')), `${i.href} has a page`)
    const hrefs = all.map(i => i.href)
    assert.equal(new Set(hrefs).size, hrefs.length, 'no page listed twice')
  })

  it('every admin page without an id in its address belongs to a listed item', () => {
    const missing = pages('app/admin').filter(p => !p.includes('[') && p !== '/admin/login').filter(p => !locate(ADMIN_AREAS, p).item)
    assert.deepEqual(missing, [])
  })

  it('finds the most specific page and its area', () => {
    assert.deepEqual([locate(ADMIN_AREAS, '/admin/inventory/reorder').item?.label, locate(ADMIN_AREAS, '/admin/inventory/reorder').area?.id], ['What to reorder', 'stock'])
    assert.equal(locate(ADMIN_AREAS, '/admin/receivables/invoice/abc').item?.label, 'Customer accounts')
    assert.equal(locate(ADMIN_AREAS, '/admin/online-store/assistant/live').item?.label, 'Live chat')
    assert.equal(locate(ADMIN_AREAS, '/admin/online-store/assistant').item?.label, 'AI assistant')
    assert.equal(locate(ADMIN_AREAS, '/admin/launch').item?.label, 'Health')
    assert.equal(locate(ADMIN_AREAS, '/admin').area?.id, 'home')
    assert.equal(locate(ADMIN_AREAS, '/admin/orders/123').area?.id, 'sell')
    assert.deepEqual([locate(ADMIN_AREAS, '/admin/hub/money').item?.label, locate(ADMIN_AREAS, '/admin/hub/money').area?.id], ['Overview', 'money'])
    assert.equal(locate(ADMIN_AREAS, '/admin/online-store').item?.label, 'Store overview')
  })

  it('shows only what a person may open, in the order of their job', () => {
    const support = visibleAreas(p => ['dashboard.view', 'orders.view', 'customers.view', 'reviews.view'].includes(p), 'SUPPORT')
    assert.deepEqual(support.map(a => a.id), ['home', 'sell', 'customers', 'marketing'], 'an overview alone opens no area')
    assert.ok(!support.flatMap(areaItems).some(i => i.href === '/admin/payroll'), 'no payroll for support')
    const owner = visibleAreas(() => true, 'SUPER_ADMIN')
    assert.deepEqual(owner.map(a => a.id), areaOrderFor('ADMIN'))
    assert.deepEqual(areaOrderFor('EDITOR').slice(0, 2), ['home', 'website'])
    assert.deepEqual(areaOrderFor('EDITOR', true), areaOrderFor('ADMIN'), 'a custom role uses the owner order')
  })

  it('each area tab opens its overview (Home opens the Dashboard)', () => {
    for (const area of ADMIN_AREAS) assert.equal(areaHref(area), area.id === 'home' ? '/admin' : `/admin/hub/${area.id}`)
    assert.deepEqual([...HUB_AREAS].sort(), ADMIN_AREAS.filter(a => a.id !== 'home').map(a => a.id).sort())
  })

  it('search actions open real pages, only for those allowed', () => {
    for (const a of ADMIN_ACTIONS) assert.ok(existsSync(join('app', a.href.split('?')[0], 'page.tsx')), a.href)
    assert.deepEqual(visibleActions(p => p === 'payables.manage').map(a => a.label), ['New supplier bill', 'Record a supplier payment'])
  })

  it('pinned pages: known admin pages only, once each, at most 20', () => {
    assert.deepEqual(parsePins(['/admin/orders', '/admin/orders', '/admin/nope', 'https://evil.example', 7]), ['/admin/orders'])
    assert.deepEqual(parsePins(JSON.stringify(['/admin/books'])), ['/admin/books'])
    assert.deepEqual(parsePins('not json'), [])
    assert.equal(parsePins(ADMIN_AREAS.flatMap(areaItems).map(i => i.href)).length, 20)
  })
})
