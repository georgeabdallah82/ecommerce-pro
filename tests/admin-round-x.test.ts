import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { countsAsPageView, notePageView, pageKey, pageName, parsePageTiming, slowestPages } from '@/lib/page-timing'
import { queryEnded, queryStarted } from '@/lib/db-request-stats'
import { activityLine } from '@/lib/staff-activity'

const read = (p: string) => readFileSync(p, 'utf8')

describe('slowest pages', () => {
  it('times admin pages people wait on, one label per screen', () => {
    assert.equal(countsAsPageView('GET', '/admin/orders', 'text/html', false), true)
    assert.equal(countsAsPageView('GET', '/admin/orders', '*/*', true), true, 'in-app page move')
    assert.equal(countsAsPageView('POST', '/admin/orders', 'text/html', false), false)
    assert.equal(countsAsPageView('GET', '/admin/login', 'text/html', false), false)
    assert.equal(countsAsPageView('GET', '/api/admin/orders', 'application/json', false), false)
    assert.equal(countsAsPageView('GET', '/shop', 'text/html', false), false)
    assert.equal(pageKey('/admin/orders/cmy1yde35000aqp7dyj93johl'), '/admin/orders/[id]')
    assert.equal(pageKey('/admin/products/'), '/admin/products')
    assert.equal(pageName('/admin/orders/[id]', []), 'An order')
    assert.equal(pageName('/admin/website-status', []), 'Website status')
    assert.equal(pageName('/admin/orders', [{ href: '/admin/orders', label: 'Orders' }]), 'Orders')
  })
  it('ranks by the typical time, shows the slowest 1 in 20, and leaves out pages seen only once or twice', () => {
    const now = Date.UTC(2026, 11, 26, 12)
    let state = parsePageTiming(null)
    for (const ms of [800, 900, 1000, 1100, 4000]) state = notePageView(state, now, '/admin/books', ms, ms / 2)
    for (const ms of [200, 300, 250]) state = notePageView(state, now, '/admin/orders', ms, 100)
    state = notePageView(state, now, '/admin/rare', 9000, 0)
    const top = slowestPages(parsePageTiming(JSON.stringify(state)), now)
    assert.deepEqual(top.map(p => p.page), ['/admin/books', '/admin/orders'])
    assert.equal(top[0].typicalMs, 1000)
    assert.equal(top[0].slowMs, 4000)
    assert.equal(top[0].dbShare, 50)
    assert.deepEqual(slowestPages(state, now + 9 * 86_400_000), [], 'older than a week drops out')
  })
  it('counts database time once while queries overlap', () => {
    const stats = { queries: 0, ms: 0, retries: 0, timeouts: 0, inFlight: 0 }
    queryStarted(stats, 0); queryStarted(stats, 10); queryEnded(stats, 50); queryEnded(stats, 60)
    queryStarted(stats, 100); queryEnded(stats, 120)
    assert.equal(stats.ms, 80)
  })
  it('the Worker records a page once its last byte is sent, and Website status shows the card', () => {
    assert.match(read('worker.ts'), /pending\.push\(response\.body\.pipeTo\(writable\)\.then\(recordPage, \(\) => undefined\)\)/)
    assert.match(read('app/admin/website-status/page.tsx'), /<SlowPagesCard \/>/)
  })
})

describe('staff activity', () => {
  it('says each step in plain words with the order number', () => {
    assert.equal(activityLine('order.updated', 'Order', { statusChanged: true, to: 'CONFIRMED' }, '7581'), 'Confirmed #7581')
    assert.equal(activityLine('order.updated', 'Order', { statusChanged: true, to: 'DELIVERED' }, '7569'), 'Delivered #7569')
    assert.equal(activityLine('order.note_added', 'Order', {}, '7579'), 'Note on #7579')
    assert.equal(activityLine('staff_time.clock_in', 'TimeEntry', {}), 'Clocked in')
    assert.equal(activityLine('payables.bill_created', 'SupplierBill', {}), 'Payables bill created')
  })
  it('is for people who may read the activity log, in the Home menu, and links to that person\'s log', () => {
    assert.match(read('app/admin/staff-activity/page.tsx'), /await requirePermission\('activity\.view'\)/)
    assert.match(read('lib/admin-areas.ts'), /href: '\/admin\/staff-activity', label: 'Staff activity', permission: 'activity\.view'/)
    assert.match(read('app/admin/activity/page.tsx'), /const where = actorId \? \{ actorId \} : \{\}/)
  })
})

describe('one-row next step and the redesigned lists', () => {
  it('confirms a new order from one row with the same answer choices', () => {
    const detail = read('components/order-detail-admin.tsx')
    assert.match(detail, /<label className=\{s\.answer\}>They said/)
    assert.match(detail, /recordWhatsappAnswer\(e\.target\.value as keyof typeof WHATSAPP_OUTCOMES\)/)
  })
  it('Inventory − and + change the count straight away and keep it in the stock history', () => {
    const inv = read('components/inventory-admin-pro.tsx')
    assert.match(inv, /async function quickStep\(row: InventoryRow, change: 1 \| -1\)/)
    assert.match(inv, /api\('\/api\/admin\/inventory', \{ method: 'PATCH'/)
  })
  it('search fields drawn inside their own box stay see-through in dark mode', () => {
    assert.match(read('app/admin/admin-midnight.css'), /:not\(\[data-bare\]\), select, textarea\)/)
    for (const f of ['admin-products-list', 'customers-admin', 'inventory-admin-pro', 'orders-admin-shopify']) assert.match(read(`components/${f}.tsx`), /data-bare/, f)
  })
  it('customer rows show last order and what is owed, from one shared helper', () => {
    assert.match(read('app/api/admin/customers/route.ts'), /await hydrateCustomerRows\(rows\)/)
    assert.match(read('app/admin/customers/page.tsx'), /hydrateCustomerRows\(rows\)/)
  })
})
