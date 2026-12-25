import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

// Every API route either checks who is asking, or is on the public list below with the reason it is public
// (docs/security-hardening-2026-12.md). A new route that forgets its check fails here, before it can ship.

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? routes(path) : name === 'route.ts' ? [path] : []
  })
}
const all = routes('app/api').map(p => p.replace(/\\/g, '/'))
const key = (p: string) => p.replace(/^app\/api\//, '').replace(/\/route\.ts$/, '')
const src = (p: string) => readFileSync(p, 'utf8')

const SIGNED_IN = /\b(requirePermission|requireStaff|requireUser|requireMobileUser|requireMobileStaff)\(/
const INTERNAL = /\b(isInternalJobRequest|verifyAlertToken|timingSafeEqual)\(/
const RATE_LIMITED = /\bconsume(Durable)?RateLimit\(/

// Public on purpose. Each says why, and what protects it instead of a sign-in.
const PUBLIC: Record<string, string> = {
  'admin/login': 'staff sign-in: password, lockout, rate limit',
  'admin/login/code': 'staff sign-in, 2-step code: signed ticket, rate limit',
  'admin/login/enroll': 'staff sign-in, setting up 2-step: signed ticket, rate limit',
  'admin/notifications/push': 'staff push: checks the signed-in staff member itself',
  'mobile/v1/auth/login': 'app sign-in: password, rate limit',
  'mobile/v1/auth/code': 'app sign-in, 2-step code: rate limit',
  'analytics/meta': 'shopper event for ads: rate limited, no data returned',
  'analytics/visit': 'shopper page view: rate limited, no data returned',
  'assistant': 'shopping assistant: rate limited, daily budget',
  'assistant/live': 'live chat presence: rate limited',
  'auth/forgot-password': 'same answer whether or not the email exists; rate limited',
  'auth/logout': 'ends your own session',
  'auth/phone/start': 'WhatsApp sign-in code: limits per IP, number, day and store',
  'auth/phone/verify': 'WhatsApp sign-in code check: attempts limited',
  'auth/resend-verification': 'rate limited',
  'auth/reset-password': 'single-use hashed token, rate limited',
  'auth/session': 'says who you are, or nobody',
  'auth/verify-email': 'single-use token',
  'back-in-stock': 'rate limited sign-up',
  'bundles': 'public catalogue',
  'cart/validate': 'public prices and stock, rate limited',
  'checkout': 'placing an order: rate limited, prices worked out on the server',
  'checkout/progress': 'the shopper\'s own checkout, rate limited',
  'checkout/quote': 'public prices, rate limited',
  'checkout/shipping-rates': 'public rates, rate limited',
  'driver/[token]': 'a driver\'s private link (signed), rate limited',
  'health': 'is the store up',
  'health/version': 'which version runs (for the deploy check)',
  'image-proxy': 'listed image hosts only, every redirect checked, rate limited',
  'invite': 'invite link, rate limited',
  'invoice/[id]/pay': 'invoice link signed per invoice, rate limited',
  'media/[key]': 'public product images; private payment proofs are refused here',
  'navigation': 'public menus',
  'newsletter': 'rate limited sign-up',
  'orders': 'retired: answers 410',
  'orders/lookup': 'order number plus its phone or email, rate limited per order',
  'orders/payment-proof': 'the order\'s own view code, email or account; size and type checked',
  'payments/areeba/return': 'payment verified with the gateway, never trusted from the browser',
  'payments/areeba/invoice-return': 'an invoice card payment (lib/invoice-online.ts): server-signed return link, verified with the gateway',
  'payments/invoice-proof': 'a customer sending a transfer receipt from an invoice\'s private link: the link\'s signed code is the key, rate limited, the file checked by what it is',
  'payments/invoice-pay': 'a customer paying an invoice from its private link: the link\'s signed code is the key, rate limited',
  'payments/areeba/webhook': 'payment verified with the gateway, never trusted from the body',
  'products': 'public catalogue, rate limited',
  'push/subscribe': 'rate limited',
  'questions': 'rate limited product questions',
  'refill/stop': 'signed link, rate limited',
  'reviews': 'rate limited',
  'reviews/order': 'signed review link per order, rate limited',
  'reviews/photo': 'rate limited, size and real image type checked',
  'store/collections': 'public catalogue',
  'store/recommendations': 'public catalogue',
  'store/settings': 'only the settings listed as public',
  'storefront/theme': 'public theme',
  'tracking/[token]': 'delivery tracking link (long random token)',
  'unsubscribe': 'signed link, rate limited',
  'v1/products': 'API key with the products.read scope',
  'welcome': 'rate limited',
  'wholesale': 'rate limited enquiry form',
  'wishlist': 'the shopper\'s own wishlist, rate limited',
}

describe('every API route checks who is asking, or is public on purpose', () => {
  it('admin, account, till and app routes need a signed-in user with the right permission', () => {
    const missing = all.filter(p => /^app\/api\/(admin|account|pos|mobile)\//.test(p) && !PUBLIC[key(p)] && !SIGNED_IN.test(src(p))).map(key)
    assert.deepEqual(missing, [])
  })

  it('internal job routes need the scheduler\'s own key or GitHub\'s signed token', () => {
    const missing = all.filter(p => p.startsWith('app/api/internal/') && !INTERNAL.test(src(p))).map(key)
    assert.deepEqual(missing, [])
  })

  it('every other route is on the public list, with its reason', () => {
    const unlisted = all.filter(p => !/^app\/api\/(admin|account|pos|mobile|internal)\//.test(p) && !PUBLIC[key(p)]).map(key)
    assert.deepEqual(unlisted, [], 'a new public route: add a sign-in check, or list it here with why it is public')
  })

  it('public routes that write or send something are rate limited', () => {
    const writes = /export (async )?function (POST|PUT|PATCH|DELETE)/
    const exempt = new Set(['orders', 'auth/logout', 'auth/phone/start', 'auth/phone/verify', 'assistant/live', 'admin/notifications/push', 'cart/validate', 'checkout/quote', 'analytics/meta', 'analytics/visit', 'products', 'wishlist'])
    const unlimited = all.filter(p => PUBLIC[key(p)] && !exempt.has(key(p)) && writes.test(src(p)) && !RATE_LIMITED.test(src(p))).map(key)
    assert.deepEqual(unlimited, [])
  })

  it('the public list names only routes that exist', () => {
    const exists = new Set(all.map(key))
    assert.deepEqual(Object.keys(PUBLIC).filter(k => !exists.has(k)), [])
  })
})
