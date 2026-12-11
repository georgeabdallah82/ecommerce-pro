import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { discountAmount, primaryMethod, settleTenders, validClientRef } from '@/lib/pos-math'
import { isPosHost, isTillPath, servedOnPosHost, storeHostOfPos } from '@/lib/pos-host'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS, hasPermission } from '@/lib/permissions'
import { PERMISSION_SECTIONS } from '@/lib/permission-groups'
import { isTrackedPath } from '@/lib/visitor-tracking'

const read = (path: string) => readFileSync(path, 'utf8')

// The shop's till (docs/till-2026-12.md).
describe('till: money', () => {
  it('a discount is a fixed amount or a percentage, never more than the basket', () => {
    assert.equal(discountAmount(3900, { type: 'percent', value: 10 }), 390)
    assert.equal(discountAmount(3900, { type: 'amount', value: 500 }), 500)
    assert.equal(discountAmount(3900, { type: 'amount', value: 99999 }), 3900)
    assert.equal(discountAmount(3900, { type: 'percent', value: 250 }), 3900)
    assert.equal(discountAmount(3900, { type: 'percent', value: -5 }), 0)
    assert.equal(discountAmount(3900, null), 0)
  })
  it('cash may be more than owed, and the difference is the change', () => {
    assert.deepEqual(settleTenders(16200, [{ method: 'CASH', amount: 20000 }]), { tenders: [{ method: 'CASH', amount: 16200 }], cashReceived: 20000, change: 3800 })
  })
  it('a split: card first, cash for the rest with change', () => {
    assert.deepEqual(settleTenders(7900, [{ method: 'CARD', amount: 5000 }, { method: 'CASH', amount: 3000 }]), { tenders: [{ method: 'CASH', amount: 2900 }, { method: 'CARD', amount: 5000 }], cashReceived: 3000, change: 100 })
  })
  it('refuses a short payment, card or transfer above the total, unknown methods and empty payments', () => {
    assert.throws(() => settleTenders(7900, [{ method: 'CARD', amount: 5000 }]), /29\.00 short/)
    assert.throws(() => settleTenders(7900, [{ method: 'CARD', amount: 8000 }]), /more than the total/)
    assert.throws(() => settleTenders(7900, [{ method: 'BANK_TRANSFER', amount: 4000 }, { method: 'CARD', amount: 4000 }]), /more than the total/)
    assert.throws(() => settleTenders(7900, [{ method: 'COD', amount: 7900 }]), /Unknown payment method/)
    assert.throws(() => settleTenders(7900, [{ method: 'CASH', amount: 0 }]), /above zero/)
    assert.throws(() => settleTenders(7900, []), /how the customer paid/)
    assert.throws(() => settleTenders(0, [{ method: 'CASH', amount: 100 }]), /above zero/)
  })
  it("the order's payment method is the one that paid most; cash wins a tie", () => {
    assert.equal(primaryMethod([{ method: 'CASH', amount: 2900 }, { method: 'CARD', amount: 5000 }]), 'CARD')
    assert.equal(primaryMethod([{ method: 'CARD', amount: 100 }, { method: 'CASH', amount: 100 }]), 'CASH')
  })
  it("the till's sale reference is a plain token", () => {
    assert.equal(validClientRef('3f1c9a2e7b6d4c1a'), '3f1c9a2e7b6d4c1a')
    for (const bad of ['', 'short', 'has space here', 'a'.repeat(65), '<script>alert(1)</script>', null]) assert.equal(validClientRef(bad), null, String(bad))
  })
})

describe('till: its own address', () => {
  it('pos.<domain> is the till until POS_HOST names one', () => {
    assert.equal(isPosHost('pos.yallahaul.com'), true)
    assert.equal(isPosHost('POS.yallahaul.com:443'), true)
    for (const no of ['yallahaul.com', 'admin.yallahaul.com', 'pos.', 'possum.yallahaul.com', '', null]) assert.equal(isPosHost(no as any), false, String(no))
    assert.equal(storeHostOfPos('pos.yallahaul.com'), 'yallahaul.com')
    assert.equal(storeHostOfPos('pos.localhost:8787'), 'localhost:8787')
  })
  it('serves the till, the staff sign-in, the API and files; the rest belongs to the store', () => {
    for (const yes of ['/pos', '/pos/', '/admin/login', '/admin-login', '/api/pos/sale', '/_next/static/x.js', '/favicon.ico']) assert.equal(servedOnPosHost(yes), true, yes)
    for (const no of ['/', '/shop', '/product/mug', '/admin', '/admin/orders', '/posters']) assert.equal(servedOnPosHost(no), false, no)
    assert.equal(isTillPath('/pos'), true); assert.equal(isTillPath('/posters'), false)
  })
  it('proxy.ts: the till address opens the till, guards its rewritten sign-in, and hides /pos elsewhere once POS_HOST is set', () => {
    const proxy = read('proxy.ts')
    assert.match(proxy, /const onPosHost = !onAdminHost && \(isPosHost\(host\) \|\| \(request\.headers\.get\(POS_PASS_HEADER\) === '1' && await validAdminMark\(request\.headers\.get\('x-nonce'\), request\.headers\.get\(POS_MARK_HEADER\), 'pos-host'\)\)\)/)
    assert.match(proxy, /if \(requestPath === '\/' \|\| \(\/\^\\\/admin\(\\\/\|\$\)\/\.test\(requestPath\) && requestPath !== '\/admin\/login'\)\) return NextResponse\.redirect\(`\$\{protocol\}\/\/\$\{host\}\/pos`, 307\)/)
    assert.match(proxy, /\(configuredPosHost\(\) && isTillPath\(requestPath\)\)/)
    assert.match(proxy, /headers\.delete\(POS_PASS_HEADER\); headers\.delete\(POS_MARK_HEADER\)/)
    assert.match(proxy, /if \(onAdminHost \|\| onPosHost\) response\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\)/)
  })
  it('the store extras stay off the till, and it is never counted as a visit', () => {
    assert.equal(isTrackedPath('/pos'), false)
    assert.equal(isTrackedPath('/posters'), true)
    for (const file of ['components/cookie-consent.tsx', 'components/skip-link.tsx', 'components/store-nav-runtime.tsx', 'components/market-chrome.tsx', 'components/welcome-popup.tsx'])
      assert.match(read(file), /isTillPath\(pathname\)/, file)
    assert.match(read('components/assistant-widget.tsx'), /\/\^\\\/pos\(\\\/\|\$\)\//)
    assert.match(read('lib/push-opt-in.ts'), /'\/driver', '\/pos'\]/)
  })
})

describe('till: who can sell', () => {
  it('the owner, admins and managers can sell and discount; support and editors cannot', () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] as const) { assert.equal(hasPermission(role, 'pos.sell'), true, role); assert.equal(hasPermission(role, 'pos.discount'), true, role) }
    for (const role of ['SUPPORT', 'EDITOR', 'CUSTOMER'] as const) assert.equal(hasPermission(role, 'pos.sell'), false, role)
    assert.ok(ALL_PERMISSIONS.includes('pos.sell') && ROLE_PERMISSIONS.SUPER_ADMIN.includes('pos.discount'))
  })
  it('a Cashier role can be made in Users & roles: the till, with discounts as a separate box', () => {
    const area = PERMISSION_SECTIONS.flatMap(s => s.areas).find(a => a.key === 'pos')
    assert.equal(area?.manage, 'pos.sell')
    assert.deepEqual(area?.extra?.map(e => e.permission), ['pos.discount'])
  })
  it('the sale API needs the till permission, and the discount one for a discount', () => {
    assert.match(read('app/api/pos/sale/route.ts'), /requirePermission\('pos\.sell'\)[\s\S]*canDiscount: hasPermission\(cashier, 'pos\.discount'\)/)
    assert.match(read('app/api/pos/products/route.ts'), /requirePermission\('pos\.sell'\)/)
    assert.match(read('lib/pos.ts'), /if \(wantsDiscount && !opts\.canDiscount\) throw userError/)
  })
  it('cash at the till is never a way to pay at the online checkout', () => {
    assert.match(read('app/api/checkout/route.ts'), /CASH: false,/)
  })
})
