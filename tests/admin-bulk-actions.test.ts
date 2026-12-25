import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canTransitionOrder } from '@/lib/orders'

// Bulk actions on admin lists (docs/admin-bulk-actions-2026-12.md).
const read = (p: string) => readFileSync(p, 'utf8')

describe('bulk actions', () => {
  it('orders: every bulk step is a real order step, and each acts only on orders that can make it', () => {
    const src = read('components/orders-admin-shopify.tsx')
    const steps = [...src.matchAll(/bulkStatus\('([A-Z]+)'\)/g)].map(m => m[1])
    assert.deepEqual([...new Set(steps)].sort(), ['CANCELLED', 'CONFIRMED', 'DELIVERED', 'PROCESSING', 'SHIPPED'])
    for (const to of steps) assert.ok((['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED'] as const).some(from => canTransitionOrder(from, to as never)), `${to} is reachable`)
    assert.match(src, /canTransitionOrder\(o\.status, status\)/, 'orders that cannot make the step are left out')
    assert.match(src, /Cash-on-delivery orders are recorded as paid/, 'marking delivered says it records cash collected')
    assert.match(src, /\/admin\/orders\/packing-slips\?ids=\$\{selected\.slice\(0, 100\)/, 'packing slips for the chosen orders (the page reads at most 100)')
  })

  it('products: the chosen products open in Change prices and Barcode stickers', () => {
    const list = read('components/admin-products-list.tsx')
    assert.match(list, /\/admin\/products\/prices\?ids=/)
    assert.match(list, /\/admin\/inventory\/labels\?products=/)
    const prices = read('app/admin/products/prices/page.tsx')
    assert.match(prices, /requirePermission\('products\.manage'\)/)
    assert.match(prices, /\/\^\[A-Za-z0-9_-\]\{1,40\}\$\/\.test\(id\)/, 'ids are checked before they reach the database')
    assert.match(read('components/bulk-prices.tsx'), /useState<ScopeType>\(preset\.length \? 'products' : 'all'\)/)
    const labels = read('app/admin/inventory/labels/page.tsx')
    assert.match(labels, /\/\^\[A-Za-z0-9_-\]\{1,40\}\$\/\.test\(id\)/)
    assert.match(read('components/barcode-labels.tsx'), /chosen\.includes\(r\.productId\) && canEncode\(r\.code\)/, 'one sticker each, only for codes that can print')
  })

  it('customer accounts: reminders by email to the ticked customers, through the same one-a-day action', () => {
    const src = read('components/admin-receivables.tsx')
    assert.match(src, /action: 'remind', userId: r\.userId/)
    assert.match(src, /data\.canManage && picked\.length > 0/, 'only staff who can manage accounts see it')
    assert.match(src, /r\.owed > 0/, 'customers who owe nothing are left out')
    assert.match(read('lib/receivables-server.ts'), /A reminder was already sent to this customer today/, 'the server still sends at most one a day')
  })
})
