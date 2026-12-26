import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { waitedFor } from '@/lib/order-summary-shared'

// The three main screens in Midnight Pro (docs/admin-redesign-2026-12.md, "Main screens").
const read = (p: string) => readFileSync(p, 'utf8')

describe('Orders list', () => {
  it('says how long the oldest order has waited in plain units', () => {
    const now = Date.UTC(2026, 11, 26, 12)
    assert.equal(waitedFor(null, now), '')
    assert.equal(waitedFor(new Date(now - 12 * 60_000).toISOString(), now), '12 min')
    assert.equal(waitedFor(new Date(now - 3 * 3_600_000).toISOString(), now), '3 h')
    assert.equal(waitedFor(new Date(now - 4 * 86_400_000).toISOString(), now), '4 days')
  })
  it('has summary cards that open their view, and the page still opens without them', () => {
    const list = read('components/orders-admin-shopify.tsx')
    assert.match(list, /aria-pressed=\{view === card\.view\} onClick=\{\(\) => setView\(card\.view\)\}/)
    assert.match(read('app/admin/orders/page.tsx'), /const summary = await orderSummary\(storeTimezone\)\.catch\(\(\) => null\)/)
  })
  it('lines rows up under one set of columns on wide screens and stays cards on phones', () => {
    const css = read('components/admin-orders-board.module.css')
    assert.match(css, /\.columns, \.card \{ grid-column: 1 \/ -1; display: grid; grid-template-columns: subgrid;/)
    assert.match(css, /@media \(max-width: 1279px\) \{\n  \.card \{ grid-template-columns: 18px/)
  })
})

describe('Order detail', () => {
  it('has one header with back, number, status, Print and More, and the timeline under the items', () => {
    const detail = read('components/order-detail-admin.tsx')
    assert.match(detail, /<Link className=\{s\.backIcon\} href="\/admin\/orders" aria-label="All orders"/)
    assert.match(detail, /href=\{`\/admin\/orders\/\$\{o\.id\}\/invoice`\}><FileText size=\{15\}\/> Print<\/Link>/)
    assert.ok(detail.indexOf('<h2 className={s.panelTitle}>Timeline</h2>') < detail.indexOf('<aside className={s.side}>'), 'timeline in the main column')
    assert.ok(detail.indexOf('Customer and delivery</h2>') > detail.indexOf('<aside className={s.side}>'), 'customer in the side column')
  })
})

describe('Product editor', () => {
  it('shows the title and status on one line and price and margin in the summary', () => {
    const editor = read('components/product-editor-v2.tsx')
    assert.match(editor, /<div className=\{s\.titleRow\}><h1 className=\{s\.title\}>/)
    assert.match(editor, /<span>Margin<\/span><strong className=/)
    assert.match(read('components/admin-product-editor.module.css'), /\.tabs button\.active \{ background: transparent; color: var\(--admin-ink\); border-bottom-color:/)
  })
})
