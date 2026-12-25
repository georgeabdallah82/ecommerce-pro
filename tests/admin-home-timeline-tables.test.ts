import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_HOME, HOME_BLOCKS, parseHomeLayout } from '@/lib/admin-home-layout'
import { describeAudit } from '@/lib/record-timeline'

const read = (p: string) => readFileSync(p, 'utf8')

// A Home for each person (lib/admin-home-layout.ts, docs/admin-custom-home-2026-12.md).
describe('custom Home', () => {
  it('keeps every block once, in the chosen order, and only known blocks', () => {
    assert.deepEqual(parseHomeLayout(undefined), DEFAULT_HOME)
    assert.deepEqual(parseHomeLayout('junk'), DEFAULT_HOME)
    const l = parseHomeLayout({ order: ['sales', 'kpis', 'sales', 'nope'], hidden: ['charts', 'nope', 'charts'] })
    assert.ok(l.order.indexOf('sales') < l.order.indexOf('kpis'), 'the chosen order is kept')
    assert.equal(l.order[0], 'attention', 'a block it did not name goes back to its standard place')
    assert.equal(l.order.length, HOME_BLOCKS.length, 'blocks it did not name are added back')
    assert.deepEqual([...l.order].sort(), HOME_BLOCKS.map(b => b.id).sort())
    assert.deepEqual(l.hidden, ['charts'])
  })

  it('the Home page draws every block, in the person\'s order, and money, stock and activity stay behind their permissions', () => {
    const page = read('app/admin/page.tsx')
    for (const b of HOME_BLOCKS) assert.match(page, new RegExp(`\\n    ${b.id}: `), `${b.id} is drawn`)
    assert.match(page, /layout\.order\.filter\(id => !layout\.hidden\.includes\(id\)\)\.map/)
    assert.match(page, /\{access\.money && <section className=\{v\.card\} aria-labelledby="stats-h">/)
    assert.match(page, /\{access\.stock && <section className=\{v\.card\} aria-labelledby="low-stock">/)
    assert.match(page, /\{access\.activity && <section/)
    assert.match(page, /loadNotices\(permission => hasPermission\(user, permission\), user\.id/)
  })
})

// One timeline per record (lib/record-timeline.ts, docs/admin-record-timeline-2026-12.md).
describe('record timeline', () => {
  it('describes activity in plain words', () => {
    assert.deepEqual(describeAudit('order.updated', { statusChanged: true, from: 'PENDING', to: 'CONFIRMED' }), { kind: 'status', title: 'Marked confirmed', detail: 'Was new' })
    assert.equal(describeAudit('order.updated', { detailsEdited: ['phone', 'notes'] }).detail, 'phone, notes')
    assert.equal(describeAudit('payables.bill_created', { number: 'B-7', total: 12345, currency: 'USD' }).title, 'Bill B-7 recorded')
    assert.equal(describeAudit('customer_tag.added', { tag: 'VIP' }).title, 'Tagged "VIP"')
    assert.equal(describeAudit('something.new_thing', {}).title, 'Something new thing')
  })

  it('is on the order, customer and supplier pages, each behind its own permission', () => {
    assert.match(read('components/order-detail-admin.tsx'), /<RecordTimeline type="order" id=\{o\.id\}/)
    assert.match(read('components/customer-detail-admin.tsx'), /<RecordTimeline type="customer" id=\{customer\.id\}/)
    assert.match(read('components/admin-supplier-statement.tsx'), /<RecordTimeline type="supplier" id=\{data\.supplierName\}/)
    const route = read('app/api/admin/timeline/route.ts')
    assert.match(route, /type === 'order'[\s\S]*requirePermission\('orders\.view'\)/)
    assert.match(route, /type === 'customer'[\s\S]*requirePermission\('customers\.view'\)/)
    assert.match(route, /type === 'supplier'[\s\S]*requirePermission\('payables\.view'\)/)
  })
})

// Phone-friendly tables (components/admin-table-cards.tsx, docs/admin-phone-tables-2026-12.md).
describe('phone-friendly tables', () => {
  it('turns only tables too wide for a phone into cards, labelled from their own headings', () => {
    const src = read('components/admin-table-cards.tsx')
    assert.match(src, /const PHONE = '\(max-width: 760px\)'/)
    assert.match(src, /if \(!fits\(table\) && label\(table\)\) table\.setAttribute\('data-auto-cards', ''\)/)
    assert.match(src, /\[data-keep-table\]/)
    const css = read('app/admin/admin-overhaul.css')
    assert.match(css, /@media \(max-width: 760px\) \{\n  \.adminMain table\[data-auto-cards\]/)
    assert.match(css, /content: attr\(data-col\)/)
    assert.match(read('components/admin-nav.tsx'), /<AdminTableCards \/>/)
  })

  it('documents that print as they are keep their tables', () => {
    for (const f of ['components/order-invoice.tsx', 'components/packing-slips.tsx', 'components/admin-invoice-document.tsx', 'components/pos-receipt.tsx', 'app/admin/payslips/[lineId]/page.tsx']) {
      const src = read(f)
      assert.equal((src.match(/<table\b/g) || []).length, (src.match(/<table data-keep-table/g) || []).length, f)
    }
  })
})
