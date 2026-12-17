import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { gatewayOrderFrom, verifyGatewayPayment } from '@/lib/payments'

// An order is paid only when the gateway captured exactly its total, in its currency (lib/payments.ts,
// docs/remediation-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')
const order = { amount: 4500, currency: 'USD' } // $45.00, in cents as the store keeps it
const gw = (o: Record<string, unknown>) => gatewayOrderFrom(o)

describe('verifyGatewayPayment', () => {
  it('CAPTURED for exactly the total, in the currency: paid', () => {
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 }), order).status, 'paid')
    assert.equal(verifyGatewayPayment(gw({ order: { status: 'captured', amount: '45.00', currency: 'usd', totalCapturedAmount: '45.00' } }), order).status, 'paid')
    // Major-unit rounding: 19.99 is 1999 cents, not 1998.
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 19.99, currency: 'USD', totalCapturedAmount: 19.99 }), { amount: 1999, currency: 'USD' }).status, 'paid')
  })

  it('AUTHORIZED is not paid: money held, not taken', () => {
    const v = verifyGatewayPayment(gw({ status: 'AUTHORIZED', amount: 45, currency: 'USD', totalAuthorizedAmount: 45 }), order)
    assert.equal(v.status, 'review'); assert.match(v.reason, /authorized 45 USD but did not capture it/)
  })

  it('PARTIALLY_CAPTURED is not paid', () => {
    const v = verifyGatewayPayment(gw({ status: 'PARTIALLY_CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 20 }), order)
    assert.equal(v.status, 'review'); assert.match(v.reason, /captured only 20 USD of 45\.00 USD/)
  })

  it('a capture of another amount is not paid', () => {
    for (const captured of [44.99, 1, 450, 0]) {
      const v = verifyGatewayPayment(gw({ status: 'CAPTURED', amount: captured, currency: 'USD', totalCapturedAmount: captured }), order)
      assert.equal(v.status, 'review', String(captured))
    }
    // The gateway order is for another amount even if its capture field says the total.
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 10, currency: 'USD', totalCapturedAmount: 45 }), order).status, 'review')
  })

  it('a capture in another currency is not paid', () => {
    const v = verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 45, currency: 'LBP', totalCapturedAmount: 45 }), order)
    assert.equal(v.status, 'review'); assert.match(v.reason, /LBP, the order is 45\.00 USD/)
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 45, totalCapturedAmount: 45 }), order).status, 'review', 'no currency at all')
  })

  it('CAPTURED without any amount is not paid', () => {
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', currency: 'USD' }), order).status, 'review')
  })

  it('failed, cancelled, refunded: failed; in progress: pending; disputes: review', () => {
    for (const status of ['FAILED', 'CANCELLED', 'AUTHENTICATION_UNSUCCESSFUL', 'REFUNDED', 'EXCESSIVELY_REFUNDED']) assert.equal(verifyGatewayPayment(gw({ status, currency: 'USD' }), order).status, 'failed', status)
    for (const status of ['INITIATED', 'AUTHENTICATED', 'AUTHENTICATION_INITIATED', '', 'SOMETHING_NEW']) assert.equal(verifyGatewayPayment(gw({ status, currency: 'USD' }), order).status, 'pending', status)
    for (const status of ['PARTIALLY_REFUNDED', 'CHARGEBACK_PROCESSED', 'DISPUTED']) assert.equal(verifyGatewayPayment(gw({ status, currency: 'USD' }), order).status, 'review', status)
  })

  it('a store order with nothing to pay is never paid by card', () => {
    assert.equal(verifyGatewayPayment(gw({ status: 'CAPTURED', amount: 0, currency: 'USD', totalCapturedAmount: 0 }), { amount: 0, currency: 'USD' }).status, 'review')
  })
})

describe('where the verification is used', () => {
  it('the webhook, the return and the expiry job pass the order total and currency, and flag review cases', () => {
    for (const path of ['app/api/payments/areeba/webhook/route.ts', 'app/api/payments/areeba/return/route.ts', 'app/api/internal/release-expired-reservations/route.ts']) {
      const src = read(path)
      assert.match(src, /areebaMpgsPaymentProvider\.verifyPayment\((orderNumber|order\.orderNumber), \{ amount: order\.grandTotal, currency: order\.currency \}\)/, path)
      assert.match(src, /flagPaymentForReview\(order, verdict\.reason, '(webhook|return|expiry)'\)/, path)
      assert.doesNotMatch(src, /getPaymentStatus\(/, path)
    }
    // The old rule is gone.
    assert.doesNotMatch(read('lib/payments.ts'), /\['CAPTURED','AUTHORIZED','PARTIALLY_CAPTURED'\]\.includes\(status\)\)return 'paid'/)
  })

  it('no card session for a zero total; a free draft invoice is refused before an order is made', () => {
    assert.match(read('lib/payments.ts'), /if\(!Number\.isInteger\(input\.amount\)\|\|input\.amount<=0\|\|!input\.currency\)throw userError\('There is no amount to pay by card\.'\)/)
    const pay = read('app/api/invoice/[id]/pay/route.ts')
    assert.ok(pay.indexOf("if (!(draft.grandTotal > 0)) return json(") < pay.indexOf('await completeDraftOrder(id, PaymentMethod.CARD)'))
  })
})
