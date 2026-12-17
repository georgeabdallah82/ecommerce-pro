import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { db } from '@/lib/prisma'
import { encryptPaymentSecret } from '@/lib/payment-config'
import { POST as webhook } from '@/app/api/payments/areeba/webhook/route'
import { POST as releaseJob } from '@/app/api/internal/release-expired-reservations/route'

// A card order from checkout to its outcome, through the real routes on the in-memory store:
//   checkout's reservation -> the gateway's notification (signed, replayed, racing) -> the expiry job.
// No real payment: the gateway's "what happened to this order" answer is the only thing stubbed, at its HTTPS URL.

const SECRET = 'journey-notification-secret'
const gatewayAnswer = new Map<string, string>() // order number -> the gateway's order status
const realFetch = global.fetch
const quiet = { info: console.info, warn: console.warn, log: console.log, error: console.error }

before(async () => {
  process.env.AUTH_SECRET ||= 'journey-test-auth-secret-0123456789abcdef'
  process.env.AREEBA_WEBHOOK_SECRET = SECRET
  process.env.CRON_SECRET = 'journey-cron-secret'
  for (const [key, value] of Object.entries({ 'payment.areeba.merchantId': 'TESTMERCHANT', 'payment.areeba.apiPassword': encryptPaymentSecret('not-a-real-password') }))
    await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } } as any)
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    assert.equal(url.hostname, 'epayment.areeba.com', 'only the gateway is ever called')
    const orderNumber = decodeURIComponent(url.pathname.split('/order/')[1] || '').split('/')[0]
    return new Response(JSON.stringify({ order: { status: gatewayAnswer.get(orderNumber) || 'INITIATED', totalRefundedAmount: 0, ...(gatewayAnswer.get(orderNumber) === 'CAPTURED' ? { amount: 25, currency: 'USD', totalCapturedAmount: 25 } : {}) }, transaction: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  console.info = console.log = () => {}
})
after(() => { global.fetch = realFetch; Object.assign(console, quiet) })

// What checkout leaves for a card order: the order, its checkout record, the gateway session, and the held stock.
async function cardCheckout(orderNumber: string, minutesAgo: number) {
  const createdAt = new Date(Date.now() - minutesAgo * 60_000)
  const order = await db.order.create({ data: { orderNumber, email: 'shopper@test.dev', status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod: 'CARD', subtotal: 2500, grandTotal: 2500, currency: 'USD', shippingAddressJson: '{}', createdAt, paymentTransactions: { create: { provider: 'checkout', status: 'created', amount: 2500, currency: 'USD' } } } as any })
  await db.paymentTransaction.create({ data: { orderId: order.id, provider: 'areeba_mpgs', status: 'pending', amount: 2500, currency: 'USD', externalId: `sess-${orderNumber}` } as any })
  const stock = await db.inventoryItem.create({ data: { productId: `prod-${orderNumber}`, quantity: 4, reserved: 1 } as any })
  await db.inventoryMovement.create({ data: { inventoryId: stock.id, type: 'SALE_RESERVATION', quantity: 1, reason: 'Checkout reservation', referenceId: orderNumber } as any })
  return { id: order.id, stockId: stock.id }
}
const notify = (orderNumber: string, headers: Record<string, string> = { 'x-notification-secret': SECRET }) =>
  webhook(new Request('https://yallahaul.test/api/payments/areeba/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers }, body: JSON.stringify({ order: { id: orderNumber } }) }))
const runExpiry = () => releaseJob(new Request('https://yallahaul.test/api/internal/release-expired-reservations', { method: 'POST', headers: { authorization: 'Bearer journey-cron-secret' } }))
const orderRow = (id: string) => db.order.findUnique({ where: { id } })
const movements = (orderNumber: string, type: string) => db.inventoryMovement.findMany({ where: { referenceId: orderNumber, type } as any })

describe('journey: a card payment from notification to the expiry job', () => {
  it('refuses a notification without the gateway secret, and changes nothing', async () => {
    const n = 'ORD-J-AUTH'
    const { id } = await cardCheckout(n, 5)
    gatewayAnswer.set(n, 'CAPTURED')
    assert.equal((await notify(n, {})).status, 401)
    assert.equal((await notify(n, { 'x-notification-secret': 'guess' })).status, 401)
    assert.equal((await orderRow(id))?.paymentStatus, 'UNPAID')
  })

  it('a paid order is marked paid once, however many notifications arrive at once, and the expiry job leaves it alone', async () => {
    const n = 'ORD-J-PAID'
    const { id } = await cardCheckout(n, 120) // old enough that the expiry job would release it if unpaid
    gatewayAnswer.set(n, 'CAPTURED')
    const answers = await Promise.all([notify(n), notify(n), notify(n)])
    assert.deepEqual(answers.map(r => r.status), [200, 200, 200])
    assert.equal((await orderRow(id))?.paymentStatus, 'PAID')
    // That the paid step itself runs once (one confirmation, one sale report) is pinned in tests/payment-outcome.test.ts.
    assert.equal((await notify(n)).status, 200, 'a late replay is answered, not an error the gateway would keep retrying')

    assert.equal((await runExpiry()).status, 200)
    const row = await orderRow(id)
    assert.equal(row?.status, 'PENDING', 'a paid order waits for staff, it is never cancelled by the expiry job')
    assert.equal((await movements(n, 'SALE_RELEASE')).length, 0)
  })

  it('a failed payment cancels the order; replays do not repeat it', async () => {
    const n = 'ORD-J-FAIL'
    const { id } = await cardCheckout(n, 5)
    gatewayAnswer.set(n, 'FAILED')
    // One after another here; simultaneous replays are proven on real PostgreSQL (see the paid case's note).
    for (let i = 0; i < 3; i++) assert.equal((await notify(n)).status, 200)
    const row = await orderRow(id)
    assert.equal(row?.paymentStatus, 'FAILED')
    assert.equal(row?.status, 'CANCELLED')
    assert.ok((await movements(n, 'SALE_RELEASE')).length <= 1, 'held stock is given back at most once')
  })

  it('an abandoned card checkout is released once by the expiry job, after asking the gateway', async () => {
    const n = 'ORD-J-ABANDON'
    const { id, stockId } = await cardCheckout(n, 120)
    gatewayAnswer.set(n, 'INITIATED')
    // Run after run (the cron fires every 15 minutes). Two runs at the very same moment are proven on real
    // PostgreSQL: the in-memory store does not apply the claim's status condition, so it cannot show that race.
    const first = await runExpiry(); const second = await runExpiry()
    assert.equal(first.status, 200); assert.equal(second.status, 200)
    assert.equal((await first.json()).released, 1)
    assert.equal((await second.json()).released, 0)
    assert.equal((await orderRow(id))?.status, 'CANCELLED')
    assert.equal((await movements(n, 'SALE_RELEASE')).length, 1)
    assert.equal((await db.inventoryItem.findUnique({ where: { id: stockId } }))?.reserved, 0)
  })

  it('a checkout the gateway reports paid late is kept and marked paid by the expiry job instead of released', async () => {
    const n = 'ORD-J-LATE'
    const { id } = await cardCheckout(n, 120)
    gatewayAnswer.set(n, 'CAPTURED') // the notification never arrived
    const result = await (await runExpiry()).json()
    assert.ok(result.paid >= 1)
    const row = await orderRow(id)
    assert.equal(row?.paymentStatus, 'PAID')
    assert.equal(row?.status, 'PENDING')
    assert.equal((await movements(n, 'SALE_RELEASE')).length, 0)
  })

  it('a notification for an unknown or malformed order is answered without touching anything', async () => {
    assert.equal((await notify('ORD-J-NOPE')).status, 409)
    const bad = await webhook(new Request('https://yallahaul.test/api/payments/areeba/webhook', { method: 'POST', headers: { 'x-notification-secret': SECRET, 'x-forwarded-for': '203.0.113.9' }, body: 'not json' }))
    assert.equal(bad.status, 400)
  })
})
