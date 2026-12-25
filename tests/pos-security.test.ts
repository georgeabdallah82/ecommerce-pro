import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

// Phase 10 (docs/pos-final-report-2026-12.md): the POS's security rules, kept true for every route that exists now
// and every route added later. The same rules were checked live against the built Worker with real sessions.
const read = (path: string) => readFileSync(path, 'utf8')
const routes = (dir: string): string[] => readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? routes(p) : name === 'route.ts' ? [p] : [] })
const posRoutes = routes('app/api/pos')

describe('POS security (every route)', () => {
  it('every POS route needs a signed-in staff member with the POS permission (or checks one itself)', () => {
    assert.ok(posRoutes.length >= 12, `${posRoutes.length} routes`)
    for (const path of posRoutes) {
      const src = read(path)
      const handlers = [...src.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b[\s\S]*?(?=\nexport async function|\n*$)/g)]
      assert.ok(handlers.length, path)
      for (const h of handlers) assert.match(h[0], /await requirePermission\('pos\.sell'\)|await requireStaff\(\)[\s\S]*hasPermission\(/, `${path} ${h[1]}`)
    }
  })
  it('POS answers are never cached', () => {
    for (const path of posRoutes) assert.match(read(path), /no-store/, path)
  })
  it('money is written in one all-or-nothing transaction, never step by step', () => {
    for (const path of ['lib/pos.ts', 'lib/pos-returns.ts', 'lib/pos-shift.ts', 'lib/barcodes.ts', 'lib/pos-accounts.ts']) {
      const src = read(path)
      const txs = src.match(/\$transaction\(/g) || []
      const required = src.match(/\{ requireTransaction: true \} as any\)/g) || []
      assert.ok(txs.length > 0 && required.length >= txs.length, `${path}: ${txs.length} transactions, ${required.length} required`)
    }
  })
  it('prices, totals, discounts and refunds are the server\'s: the POS screen only says what and how many', () => {
    const pos = read('lib/pos.ts')
    // The product's own price, then the customer's price list (docs/price-lists-2026-12.md), both read on the server.
    assert.match(pos, /const ownPrice = variant\?\.price \?\? product\.basePrice/)
    assert.match(pos, /const customerList = await customerPriceList\(extra\.customer\?\.userId\)/)
    assert.match(pos, /const listPrice = fromList\.price/)
    assert.match(pos, /Math\.round\(Number\(input\.expectedTotal\)\) !== priced\.total/)
    assert.match(read('lib/pos-returns.ts'), /if \(value !== prepared\.value\) throw userError/)
  })
  it('lookups that could be guessed are limited per cashier and refused when the limit cannot be checked', () => {
    for (const path of ['app/api/pos/customers/route.ts', 'app/api/pos/gift-cards/route.ts', 'app/api/pos/receipt/send/route.ts']) assert.match(read(path), /consumeDurableRateLimit\([^)]*failClosed: true/, path)
  })
  it('a manager PIN is hashed and locks after 5 wrong tries; staff approve only with pos.approve', () => {
    const a = read('lib/pos-approval.ts')
    assert.match(a, /export const PIN_MAX_TRIES = 5/)
    assert.match(a, /verifyPassword\(pin, row\.pinHash\)/)
    assert.match(a, /if \(hasPermission\(actor, 'pos\.approve'\)\) return/)
  })
  it('the cost of goods never reaches the POS screen', () => {
    const pricing = read('lib/pos.ts').split('export async function priceCart')[1].split('// ---- Recording a sale')[0]
    assert.doesNotMatch(pricing, /costPrice|unitCost/)
    for (const path of ['app/api/pos/products/route.ts', 'app/api/pos/cart/route.ts']) assert.doesNotMatch(read(path), /costPrice|unitCost/, path)
  })
  it('customers are shown masked to cashiers, and only customer accounts can be put on a sale', () => {
    const b = read('lib/pos-balances.ts')
    assert.match(b, /email: maskEmail\(u\.email\), phone: maskTail\(u\.phone\)/)
    assert.match(b, /where: \{ id, role: 'CUSTOMER', isActive: true \}/)
  })

  it('"My sales" shows a cashier only their own work, without the drawer total, and the day report is for Reports staff', () => {
    const mine = read('app/api/pos/shift/activity/route.ts')
    assert.match(mine, /await requirePermission\('pos\.sell'\)/)
    assert.match(mine, /myActivity\(cashier\.id, scope, shift\?\.id \?\? null\)/)
    assert.doesNotMatch(mine, /searchParams\.get\('(id|cashier|shift)/)
    const lib = read('lib/pos-activity.ts')
    assert.match(lib, /db\.posShift\.findMany\(\{ where: \{ id: currentShiftId, cashierId \}/)
    assert.match(lib, /view === 'admin' \? \{ name: c\.name\?\.trim\(\) \|\| null, email: c\.email, phone: c\.phone \} : \{ name: shortName\(c\.name\), email: null, phone: null \}/)
    const myFn = lib.slice(lib.indexOf('export async function myActivity'), lib.indexOf('// ---- The owner'))
    assert.doesNotMatch(myFn, /expectedUsd|expectedLbp|summarize\(|shiftReport\(/)
    const day = read('app/api/admin/reports/pos-day/route.ts')
    assert.match(day, /await requirePermission\('reports\.view'\)/)
    assert.match(day, /no-store/)
    assert.match(read('app/admin/pos/day/page.tsx'), /await requirePermission\('reports\.view'\)/)
  })

  it('only a manager (pos.approve) can end another cashier\'s shift, and it needs a reason', () => {
    const route = read('app/api/admin/pos/shifts/route.ts')
    const post = route.slice(route.indexOf('export async function POST'))
    assert.match(post, /const manager = await requirePermission\('pos\.approve'\)/)
    assert.match(post, /await audit\(manager\.id, 'pos\.shift_closed_by_manager'/)
    assert.match(post, /no-store|NO_STORE/)
    const lib = read('lib/pos-shift.ts')
    assert.match(lib, /if \(note\.length < 3\) throw userError\('Say why/)
    assert.match(lib, /status: \{ in: \['OPEN', 'SUSPENDED'\] \} \}, data: \{ status: 'CLOSED', registerOpenKey: null, cashierOpenKey: null, closedAt: new Date\(\), closedById: managerId \}/)
  })

  it('the POS lists over any dates are for Reports staff, and the POS menu only links what the person may open', () => {
    const route = read('app/api/admin/pos/history/route.ts')
    assert.match(route, /await requirePermission\('reports\.view'\)/)
    assert.match(route, /no-store/)
    for (const page of ['invoices', 'returns', 'payments', 'activity']) assert.match(read(`app/admin/pos/${page}/page.tsx`), /await requirePermission\('reports\.view'\)/, page)
    const hub = read('app/admin/pos/page.tsx')
    assert.match(hub, /col\.items\.filter\(i => i\.planned \|\| can\(i\.need\)\)/)
    assert.match(hub, /if \(!can\(\['settings\.view', 'reports\.view', 'pos\.approve'\]\)\) await requirePermission\('settings\.view'\)/)
    assert.match(read('lib/pos-history.ts'), /export const HISTORY_MAX_DAYS = 92/)
  })

  it('paying later: only a customer the shop switched on, above the limit only with a manager, and only managers of customers change an account', () => {
    const lib = read('lib/pos-accounts.ts')
    assert.match(lib, /if \(!acct \|\| acct\.creditLimit <= 0\) throw userError\('Paying later is not switched on/)
    assert.match(lib, /if \(balance \+ p\.amount > acct\.creditLimit && !p\.approvedById\)/)
    assert.match(lib, /if \(amount > owed\) throw userError/)
    assert.equal((lib.match(/await lockCustomer\(tx, /g) || []).length, 4, 'every write locks the customer first')
    const admin = read('app/api/admin/customers/[id]/account/route.ts')
    assert.match(admin, /export async function GET[\s\S]*?await requirePermission\('customers\.view'\)/)
    assert.match(admin, /export async function POST[\s\S]*?await requirePermission\('customers\.manage'\)/)
    for (const action of ['account.limit_set', 'account.payment_recorded', 'account.adjusted']) assert.match(admin, new RegExp(`audit\\(actor\\.id, '${action.replace('.', '\\.')}'`), action)
    assert.match(read('app/api/pos/account-payment/route.ts'), /await requirePermission\('pos\.sell'\)[\s\S]*audit\(cashier\.id, 'pos\.account_payment'/)
    assert.match(read('lib/pos-returns.ts'), /This sale was paid with coins or on account/)
  })

  it('discount codes and coins: the code\'s rules on the server, counted in the sale, coins never turned into cash', () => {
    const c = read('lib/pos-coupons.ts')
    for (const rule of [/coupon\.expiresAt && coupon\.expiresAt < now/, /coupon\.maxUses !== null && coupon\.usedCount >= coupon\.maxUses/, /coupon\.minSubtotal !== null && subtotal < coupon\.minSubtotal/, /coupon\.oncePerCustomer && await usedCodeBefore/, /coupon\.type === 'FREE_SHIPPING'/, /usedCount: \{ lt: coupon\.maxUses \}/]) assert.match(c, rule)
    assert.match(read('lib/pos.ts'), /if \(coupon && wantsDiscount\) throw userError/)
    assert.match(read('lib/pos.ts'), /if \(priced\.coupon\) await useCoupon\(tx, priced\.coupon\)/)
    const l = read('lib/pos-loyalty.ts')
    assert.match(l, /if \(balance < p\.coins\) throw userError/)
    assert.match(l, /export const EARN_EXCLUDED = new Set\(\['COINS', 'GIFT_CARD', 'STORE_CREDIT', 'EXCHANGE'\]\)/)
    const r = read('lib/pos-returns.ts')
    assert.match(r, /const NOT_MONEY = new Set\(\['ON_ACCOUNT', 'COINS'\]\)/)
    assert.match(r, /if \(nowOther > paidOther - backOther\) throw userError/)
  })

  it('per-employee settings, void history and held returns: enforced on the server, never trusting the screen', () => {
    // The personal discount limit is used wherever the shop's was, and the owner stays unlimited.
    for (const path of ['app/api/pos/cart/route.ts', 'app/api/pos/sale/route.ts']) assert.match(read(path), /discountLimit: await discountLimitForUser\(cashier, await getDiscountLimit\(\)\)/, path)
    assert.match(read('app/pos/page.tsx'), /await discountLimitForUser\(user, limit\)/)
    const st = read('lib/pos-staff.ts')
    assert.match(st, /if \(user\.role === 'SUPER_ADMIN'\) return null/)
    assert.match(st, /role: \{ not: 'CUSTOMER' \}/)
    // A register a person is not allowed to open is refused by the server, not only hidden on the screen.
    assert.match(read('lib/pos-shift.ts'), /if \(!\(await mayUseRegister\(cashierId, registerId\)\)\) throw userError/)
    assert.match(read('app/api/pos/session/route.ts'), /registers\.filter\(r => !own\.registers\.length \|\| own\.registers\.includes\(r\.id\)\)/)
    const admin = read('app/api/admin/pos/staff/route.ts')
    assert.match(admin, /export async function GET[\s\S]*?await requirePermission\('settings\.view'\)/)
    assert.match(admin, /export async function POST[\s\S]*?await requirePermission\('settings\.manage'\)[\s\S]*?audit\(actor\.id, 'pos\.staff_settings'/)
    // Voids: priced on the server, recorded once, rate-limited, and no stock or money moves.
    const v = read('lib/pos-voids.ts')
    assert.match(v, /const unitPrice = v\?\.price \?\? p\.basePrice/)
    assert.doesNotMatch(v, /i\?\.unitPrice|i\.unitPrice|inventory|payment/i)
    assert.match(v, /clientRef: \{ startsWith: `\$\{ref\}:` \}/)
    const route = read('app/api/pos/void/route.ts')
    assert.match(route, /await requirePermission\('pos\.sell'\)[\s\S]*consumeDurableRateLimit\(`pos-void:\$\{cashier\.id\}`/)
    assert.match(read('app/admin/pos/voids/page.tsx'), /await requirePermission\('reports\.view'\)/)
    // The POS keeps voids it could not send and sends them later; a held return keeps no customer details.
    const till = read('components/pos-till.tsx')
    assert.match(till, /if \(next < line\.quantity\) reportVoid\(/)
    assert.match(till, /reportVoid\('CART_CLEARED'/); assert.match(till, /reportVoid\('HELD_DISCARDED'/)
    const ret = read('components/pos-returns.tsx')
    assert.match(ret, /type HeldReturn = \{ id: string; number: string; counts: .*?\}>; reason: string; other: string; method: RefundMethod; summary: string; value: number; savedAt: number \}/)
    assert.doesNotMatch(ret.match(/type HeldReturn = [^\n]+/)![0], /phone|email|name:/)
    assert.match(ret, /Math\.min\(c\.quantity, l\.quantity - l\.returned\)/)
  })

  it('moving a register to another POS needs a manager\'s approval first, and is recorded with the move', () => {
    const route = read('app/api/pos/shift/route.ts')
    assert.match(route, /if \(action === 'move'\) \{\s*const approver = await approverFor\(cashier, body\.approval\)\s*const shift = await moveShift\(cashier\.id, terminalId, approver\.id\)/)
    const lib = read('lib/pos-shift.ts')
    const move = lib.slice(lib.indexOf('export async function moveShift'), lib.indexOf('// The shift a sale or movement goes to'))
    assert.match(move, /db\.\$transaction\(/)
    assert.match(move, /where: \{ id: shift\.id, cashierId, terminalId: shift\.terminalId, status: \{ in: \['OPEN', 'SUSPENDED'\] \} \}/)
    assert.match(move, /tx\.auditLog\.create\(\{ data: \{ actorId: cashierId, action: 'pos\.shift_moved'/)
    // Every sale and movement still checks the POS, so the old one stops at once.
    assert.match(lib, /if \(shift\.terminalId !== terminalId\) throw userError\('Your register is open on another POS/)
  })
})
