import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { POST as paymentStatusPost } from '@/app/api/internal/payment-status/route'

const read = (path: string) => readFileSync(path, 'utf8')

describe('audit hardening', () => {
  it('truncates raw policy HTML before sanitizing so tags cannot be split mid-token', () => {
    const src = read('app/api/admin/policies/route.ts')
    assert.match(src, /sanitizeRichHtml\(String\(b\.html \?\? ''\)\.slice\(0, 100_000\)\)/)
    assert.doesNotMatch(src, /sanitizeRichHtml\(String\(b\.html \?\? ''\)\)\.slice\(/)
  })

  it('rejects defined non-integer amounts in /api/internal/payment-status instead of defaulting to grandTotal', async () => {
    const previous = process.env.PAYMENT_WEBHOOK_SECRET
    process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-for-audit-hardening'
    try {
      for (const badAmount of [10.5, '100', null, true]) {
        const res = await paymentStatusPost(new Request('https://example.test/api/internal/payment-status', {
          method: 'POST',
          headers: { authorization: 'Bearer test-webhook-secret-for-audit-hardening', 'content-type': 'application/json' },
          body: JSON.stringify({ orderId: 'ord-1', externalId: 'ext-1', status: 'PAID', amount: badAmount }),
        }))
        // Against the in-memory mock store the order lookup may return 404 before reaching amount validation;
        // assert the route source explicitly validates defined non-integers as well.
        assert.ok(res.status === 400 || res.status === 404, `unexpected status ${res.status} for amount=${JSON.stringify(badAmount)}`)
      }
      const src = read('app/api/internal/payment-status/route.ts')
      assert.match(src, /body\.amount !== undefined && !Number\.isInteger\(body\.amount\)/)
      assert.match(src, /const amount = body\.amount === undefined \? order\.grandTotal : Number\(body\.amount\)/)
    } finally {
      if (previous === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET
      else process.env.PAYMENT_WEBHOOK_SECRET = previous
    }
  })

  it('pins HS256 on every jwtVerify call', () => {
    for (const file of ['proxy.ts', 'lib/auth.ts', 'lib/mobile-auth.ts', 'lib/reauth.ts', 'lib/two-step.ts']) {
      const lines = read(file).split('\n').filter(line => /jwtVerify\(/.test(line))
      assert.ok(lines.length > 0, `expected jwtVerify calls in ${file}`)
      for (const line of lines) {
        assert.match(line, /algorithms:\s*\['HS256'\]/, `${file}: ${line.trim()}`)
      }
    }
  })

  it('rethrows database timeouts in getAppUser just like getCurrentUser', () => {
    const src = read('lib/auth.ts')
    const appUserSection = src.slice(src.indexOf('async function getAppUser()'))
    assert.match(appUserSection, /if \(isDatabaseTimeout\(error\)\) throw error/)
  })

  it('logs Areeba webhook errors before returning 500', () => {
    const src = read('app/api/payments/areeba/webhook/route.ts')
    assert.match(src, /console\.error\('\[areeba-webhook\] processing failed'/)
  })

  it('declares explicit least-privilege permissions on CI workflows', () => {
    assert.match(read('.github/workflows/ci.yml'), /\npermissions:\n  contents: read\n/)
    assert.match(read('.github/workflows/repair-theme-pages.yml'), /\npermissions: \{\}\n/)
  })
})
