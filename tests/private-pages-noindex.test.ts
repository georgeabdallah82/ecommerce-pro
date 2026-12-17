import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { isPrivatePage, robotsDisallow } from '@/lib/private-paths'
import robots from '@/app/robots'

// Carts, checkouts, orders, invoices, receipts and accounts are never listed by search engines
// (docs/remediation-2026-12.md, P2).
describe('private pages are not indexed', () => {
  it('knows which pages are private', () => {
    for (const p of ['/cart', '/checkout', '/order/success', '/orders/lookup', '/invoice/abc', '/pay-invoice/abc', '/receipt/abc', '/refill/1001', '/driver/tok', '/review/1001', '/account', '/account/orders', '/admin', '/admin/products', '/admin-login', '/pos', '/api/cart', '/maintenance'])
      assert.equal(isPrivatePage(p), true, p)
    for (const p of ['/', '/shop', '/product/mug', '/collections/new', '/blog', '/blog/post', '/cartoons', '/accounting', '/posters', '/privacy-policy'])
      assert.equal(isPrivatePage(p), false, p)
  })

  it('robots.txt lists each private page and its Arabic address, and nothing public', () => {
    const disallow = robotsDisallow()
    for (const p of ['/cart$', '/cart/', '/checkout$', '/order/', '/pay-invoice/', '/account$', '/account/', '/ar/checkout$', '/ar/order/', '/api/'])
      assert.ok(disallow.includes(p), p)
    assert.ok(!disallow.some(p => p === '/' || p.startsWith('/product') || p.startsWith('/shop')))
    const rules = robots().rules as { disallow: string[] }[]
    assert.deepEqual(rules[0].disallow, disallow)
  })

  it('the proxy sends X-Robots-Tag: noindex on private pages', () => {
    const proxy = readFileSync('proxy.ts', 'utf8')
    assert.match(proxy, /if \(onAdminHost \|\| onPosHost \|\| isPrivatePage\(pathname\)\) response\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\)/)
  })
})
