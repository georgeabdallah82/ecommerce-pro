import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { discountAmount, primaryMethod, settleTenders, validClientRef } from '@/lib/pos-math'
import { isPosHost, isTillPath, servedOnPosHost, storeHostOfPos } from '@/lib/pos-host'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS, hasPermission } from '@/lib/permissions'
import { PERMISSION_SECTIONS } from '@/lib/permission-groups'
import { isTrackedPath } from '@/lib/visitor-tracking'
import { demandByPool, stockView } from '@/lib/pos-stock'
import { discountLimitFor, parseDiscountLimit, validTerminalId } from '@/lib/pos'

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
    const r = settleTenders(16200, [{ method: 'CASH', amount: 20000 }])
    assert.deepEqual({ tenders: r.tenders, cashReceived: r.cashReceived, change: r.change, changeCurrency: r.changeCurrency }, { tenders: [{ method: 'CASH', amount: 16200 }], cashReceived: 20000, change: 3800, changeCurrency: 'USD' })
    assert.deepEqual(r.drawer, { usdIn: 20000, usdOut: 3800, lbpIn: 0, lbpOut: 0 })
  })
  it('a split: card first, cash for the rest with change', () => {
    const r = settleTenders(7900, [{ method: 'CARD', amount: 5000 }, { method: 'CASH', amount: 3000 }])
    assert.deepEqual({ tenders: r.tenders, cashReceived: r.cashReceived, change: r.change }, { tenders: [{ method: 'CASH', amount: 2900 }, { method: 'CARD', amount: 5000 }], cashReceived: 3000, change: 100 })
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
  it("the POS's sale reference is a plain token", () => {
    assert.equal(validClientRef('3f1c9a2e7b6d4c1a'), '3f1c9a2e7b6d4c1a')
    for (const bad of ['', 'short', 'has space here', 'a'.repeat(65), '<script>alert(1)</script>', null]) assert.equal(validClientRef(bad), null, String(bad))
  })
})

describe('till: its own address', () => {
  it('pos.<domain> is the POS until POS_HOST names one', () => {
    assert.equal(isPosHost('pos.yallahaul.com'), true)
    assert.equal(isPosHost('POS.yallahaul.com:443'), true)
    for (const no of ['yallahaul.com', 'admin.yallahaul.com', 'pos.', 'possum.yallahaul.com', '', null]) assert.equal(isPosHost(no as any), false, String(no))
    assert.equal(storeHostOfPos('pos.yallahaul.com'), 'yallahaul.com')
    assert.equal(storeHostOfPos('pos.localhost:8787'), 'localhost:8787')
  })
  it('serves the POS, its own sign-in, the API and files; the admin sign-in and the rest are not here', () => {
    for (const yes of ['/pos', '/pos/', '/pos/login', '/api/pos/sale', '/api/admin/login', '/_next/static/x.js', '/favicon.ico']) assert.equal(servedOnPosHost(yes), true, yes)
    for (const no of ['/', '/shop', '/product/mug', '/admin', '/admin/orders', '/admin/login', '/admin-login', '/posters']) assert.equal(servedOnPosHost(no), false, no)
    assert.equal(isTillPath('/pos'), true); assert.equal(isTillPath('/posters'), false)
  })
  it('proxy.ts: the POS address opens the POS, sends sign-in to its own page, and hides /pos elsewhere once POS_HOST is set', () => {
    const proxy = read('proxy.ts')
    assert.match(proxy, /const onPosHost = !onAdminHost && \(isPosHost\(host\) \|\| \(request\.headers\.get\(POS_PASS_HEADER\) === '1' && await validAdminMark\(request\.headers\.get\('x-nonce'\), request\.headers\.get\(POS_MARK_HEADER\), 'pos-host'\)\)\)/)
    // The admin's sign-in is not on the POS address: old links land on the POS's own.
    assert.match(proxy, /if \(requestPath === '\/admin\/login' \|\| requestPath === '\/admin-login'\) return NextResponse\.redirect\(`\$\{protocol\}\/\/\$\{host\}\/pos\/login`, 307\)/)
    assert.match(proxy, /if \(requestPath === '\/' \|\| \/\^\\\/admin\(\\\/\|\$\)\/\.test\(requestPath\)\) return NextResponse\.redirect\(`\$\{protocol\}\/\/\$\{host\}\/pos`, 307\)/)
    assert.match(proxy, /\(configuredPosHost\(\) && isTillPath\(requestPath\)\)/)
    assert.match(proxy, /headers\.delete\(POS_PASS_HEADER\); headers\.delete\(POS_MARK_HEADER\)/)
    assert.match(proxy, /if \(onAdminHost \|\| onPosHost( \|\| isPrivatePage\(pathname\))?\) response\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\)/)
  })
  it('the store extras stay off the POS, and it is never counted as a visit', () => {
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
  it('a Cashier role can be made in Users & roles: the POS, with discounts as a separate box', () => {
    const area = PERMISSION_SECTIONS.flatMap(s => s.areas).find(a => a.key === 'pos')
    assert.equal(area?.manage, 'pos.sell')
    assert.deepEqual(area?.extra?.map(e => e.permission), ['pos.discount', 'pos.approve', 'pos.rates'])
  })
  it('the sale API needs the POS permission, and the discount one for a discount', () => {
    assert.match(read('app/api/pos/sale/route.ts'), /requirePermission\('pos\.sell'\)[\s\S]*canDiscount: hasPermission\(cashier, 'pos\.discount'\)/)
    assert.match(read('app/api/pos/products/route.ts'), /requirePermission\('pos\.sell'\)/)
    assert.match(read('lib/pos.ts'), /if \(wantsDiscount && !opts\.canDiscount\) throw userError/)
  })
  it('cash at the POS is never a way to pay at the online checkout', () => {
    assert.match(read('app/api/checkout/route.ts'), /CASH: false,/)
  })
})

describe('till hardening (phase 1)', () => {
  const row = (variantId: string | null, quantity: number, reserved = 0) => ({ variantId, quantity, reserved })
  it('options that share the product stock share ONE count (round 1 added them up)', () => {
    const v = stockView({ id: 'p', trackInventory: true, continueSellingWhenOutOfStock: false, inventory: [row(null, 5, 1)], variants: [{ id: 'a' }, { id: 'b' }] })
    assert.deepEqual(v.pools, { 'p:shared': 4 })
    assert.equal(v.variantPools.a, 'p:shared'); assert.equal(v.variantPools.b, 'p:shared')
    assert.equal(v.total, 4)
  })
  it('options with their own stock rows count apart; a product without options uses its shared rows', () => {
    const v = stockView({ id: 'p', trackInventory: true, continueSellingWhenOutOfStock: false, inventory: [row('a', 2), row('a', 1, 1), row('b', 0), row(null, 9)], variants: [{ id: 'a' }, { id: 'b' }] })
    assert.deepEqual(v.pools, { 'p:v:a': 2, 'p:v:b': 0 })
    assert.equal(v.total, 2)
    const mixed = stockView({ id: 'm', trackInventory: true, continueSellingWhenOutOfStock: false, inventory: [row('a', 3), row(null, 4)], variants: [{ id: 'a' }, { id: 'b' }] })
    assert.deepEqual(mixed.pools, { 'm:v:a': 3, 'm:shared': 4 }); assert.equal(mixed.total, 7)
    const plain = stockView({ id: 'q', trackInventory: true, continueSellingWhenOutOfStock: false, inventory: [row(null, 3), row(null, 2, 2)], variants: [] })
    assert.equal(plain.productPool, 'q:shared'); assert.equal(plain.total, 3)
  })
  it('untracked or keep-selling products have no limit', () => {
    assert.equal(stockView({ id: 'u', trackInventory: false, continueSellingWhenOutOfStock: false, inventory: [], variants: [] }).total, null)
    assert.equal(stockView({ id: 'u', trackInventory: true, continueSellingWhenOutOfStock: true, inventory: [], variants: [] }).unlimited, true)
    assert.deepEqual(demandByPool([{ pool: 'p:shared', quantity: 2 }, { pool: 'p:shared', quantity: 1 }, { pool: null, quantity: 5 }]), { 'p:shared': 3 })
  })
  it('the discount limit: 20% unless the owner sets another, never above 100; the owner is not limited', () => {
    assert.equal(parseDiscountLimit(undefined), 20); assert.equal(parseDiscountLimit(''), 20); assert.equal(parseDiscountLimit('35'), 35)
    assert.equal(parseDiscountLimit('250'), 100); assert.equal(parseDiscountLimit('-3'), 0); assert.equal(parseDiscountLimit('abc'), 20)
    assert.equal(discountLimitFor({ role: 'SUPER_ADMIN' }, 20), null); assert.equal(discountLimitFor({ role: 'MANAGER' }, 20), 20)
  })
  it("a till's name is a plain token", () => {
    assert.equal(validTerminalId('0f3a9c1d2b'), '0f3a9c1d2b')
    for (const bad of ['', 'short', 'with space', '<x>', null]) assert.equal(validTerminalId(bad), null, String(bad))
  })
  it('a sale is ONE all-or-nothing transaction: stock held, order and payments written, stock off the shelf', () => {
    const pos = read('lib/pos.ts')
    assert.match(pos, /\(\{ created: order, returned, issued \} = await db\.\$transaction\(async \(tx: any\) => \{[\s\S]*?await tx\.product\.findMany\([\s\S]*?for \(const line of priced\.lines\) await reserveStock\(tx,[\s\S]*?await fulfillOrderStock\(tx, created\.id\)[\s\S]*?return \{ created, returned, issued \}\s+\}, \{ requireTransaction: true \} as any\)\)/)
    assert.doesNotMatch(pos, /undoReservations|still held, not taken off the shelf/)
  })
  it('the server checks the total the cashier showed, and a reference belongs to its cashier and till', () => {
    const pos = read('lib/pos.ts')
    assert.match(pos, /Math\.round\(Number\(input\.expectedTotal\)\) !== priced\.total/)
    assert.match(pos, /if \(order\.cashierId !== cashierId \|\| order\.terminalId !== terminalId\) throw userError\('This sale reference belongs to another POS or cashier/)
    assert.match(pos, /if \(!order \|\| order\.cashierId !== cashierId \|\| order\.terminalId !== terminalId\) return \{ recorded: false as const \}/)
  })
  it("the POS's browser keeps the cart per cashier, for a working day, without customer details", () => {
    const till = read('components/pos-till.tsx')
    assert.match(till, /const cartKey = \(cashierId: string\) => `pos\.cart\.v2:\$\{cashierId\}`/)
    // An exchange waiting in the cart is kept too, but never a manager's PIN.
    assert.match(till, /storage\.set\(cartKey\(cashierId\), JSON\.stringify\(\{ lines, saleRef, discount, unsure, exchange: exchange \? \{ \.\.\.exchange, approval: null \} : null, savedAt: Date\.now\(\) \}\)\)/)
    assert.match(till, /storage\.remove\('pos\.cart\.v1'\)/)
    assert.match(till, /const signOut = async \(\) => \{\s+storage\.remove\(cartKey\(cashierId\)\)/)
  })
  it('only an exact barcode or SKU is added straight away; a name needs a deliberate choice', () => {
    const till = read('components/pos-till.tsx')
    assert.match(till, /if \(!exact \|\| !match\) \{ setNotice/)
    assert.doesNotMatch(till, /list\.length === 1 \? list\[0\]/)
    // Picked with ↓/↑ only in Name search (docs/pos-invoice-layout-2026-12.md); in Barcode search Enter is always a code.
    assert.match(till, /if \(mode === 'name' && active >= 0 && products\[active\]\) \{ choose\(products\[active\]\)/)
  })
})

describe('POS invoice layout (docs/pos-invoice-layout-2026-12.md)', () => {
  const till = read('components/pos-till.tsx')
  it('the invoice is a table with the ERP columns, and the product tiles stay on screen', () => {
    assert.match(till, /<caption className=\{s\.srOnly\}>Items on this sale<\/caption>/)
    for (const col of ['Product', 'Barcode', 'Qty.', 'Unit price', 'Disc.%', 'Total']) assert.ok(till.includes(`>${col}</th>`), col)
    assert.match(till, /<section className=\{s\.items\} aria-label="Products" id="pos-items">/)
    assert.match(till, /aria-label="Item selection" aria-expanded=\{showItems\}/)
  })
  it('the keys on the tiles; F5 never reloads the POS in the middle of a sale', () => {
    assert.match(till, /const F_KEYS: Record<string, Action> = \{ F1: 'customer', F3: 'discount', F4: 'exchange', F5: 'return', F6: 'lookup', F7: 'pay', F8: 'payments', F9: 'hold', F10: 'comment', F11: 'more' \}/)
    assert.match(till, /const CTRL_KEYS: Record<string, Action> = \{ h: 'held', i: 'mine', o: 'receipts', p: 'price' \}/)
    assert.match(till, /if \(e\.key === 'F5'\) e\.preventDefault\(\)/)
    // A key does nothing while a panel, the payment or a dialog is open.
    assert.ok(till.indexOf("if (panel) { if (e.key === 'Escape')") < till.indexOf('const shortcut ='))
    assert.ok(till.indexOf('if (picker || paying || done) return') < till.indexOf('const shortcut ='))
  })
  it('Pay keeps its rules: disabled until the cart is checked, and says when a manager must approve', () => {
    assert.match(till, /const canPay = lines\.length > 0 && total > 0 && !checking && problems\.length === 0/)
    assert.match(till, /case 'pay': if \(canPay\) openPay\(\)/)
    assert.match(till, /'manager approves the discount and prices' : hasOverrides \? 'manager approves the new price' : 'manager approves the discount'/)
  })
  it('Price check only reads: nothing is added to the sale', () => {
    const check = till.slice(till.indexOf('const priceCheck = async'), till.indexOf('// Keys anywhere on the POS'))
    assert.ok(check.length > 100)
    assert.doesNotMatch(check, /addLine|choose\(|updateLines/)
  })
})
