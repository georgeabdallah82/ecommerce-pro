import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ADMIN_AREAS, areaItems, areaOrderFor, locate, visibleAreas } from '@/lib/admin-areas'

// The admin's map (lib/admin-areas.ts, docs/admin-redesign-2026-12.md).
const pages = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const p = join(dir, name)
  if (statSync(p).isDirectory()) return pages(p)
  return name === 'page.tsx' ? [p.replace(/^app/, '').replace(/\/page\.tsx$/, '') || '/admin'] : []
})
const all = ADMIN_AREAS.flatMap(a => areaItems(a).map(i => ({ ...i, area: a.id })))

describe('admin areas', () => {
  it('every link goes to a real page, and each page is listed once', () => {
    for (const i of all) assert.ok(existsSync(join('app', i.href, 'page.tsx')), `${i.href} has a page`)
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
  })

  it('shows only what a person may open, in the order of their job', () => {
    const support = visibleAreas(p => ['dashboard.view', 'orders.view', 'customers.view', 'reviews.view'].includes(p), 'SUPPORT')
    assert.deepEqual(support.map(a => a.id), ['home', 'sell', 'customers', 'marketing'])
    assert.ok(!support.flatMap(areaItems).some(i => i.href === '/admin/payroll'), 'no payroll for support')
    const owner = visibleAreas(() => true, 'SUPER_ADMIN')
    assert.deepEqual(owner.map(a => a.id), areaOrderFor('ADMIN'))
    assert.deepEqual(areaOrderFor('EDITOR').slice(0, 2), ['home', 'website'])
    assert.deepEqual(areaOrderFor('EDITOR', true), areaOrderFor('ADMIN'), 'a custom role uses the owner order')
  })
})
