import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// The app's "Payments to review" list (app/api/mobile/v1/payment-reviews): reads the flags lib/payment-outcome.ts writes.
describe('payments to review', () => {
  const route = readFileSync('app/api/mobile/v1/payment-reviews/route.ts', 'utf8')
  it('matches the message the flag writes', () => {
    const outcome = readFileSync('lib/payment-outcome.ts', 'utf8')
    const prefix = route.match(/const REVIEW_PREFIX = '([^']+)'/)![1]
    assert.ok(outcome.includes('`' + prefix + '${reason}. It was not marked paid.'))
  })
  it('needs orders.view, lists only open orders, and is read only', () => {
    assert.match(route, /await requirePermission\('orders\.view'\)/)
    assert.match(route, /status: \{ not: 'CANCELLED' \}, paymentStatus: \{ notIn: \['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'\] \}/)
    assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/)
  })
})
