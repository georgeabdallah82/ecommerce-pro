import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { guardWrites } from './guard'

// The Areeba webhook and return link end to end on a real PostgreSQL, with the gateway's answers stubbed
// (docs/remediation-2026-12.md): an order is marked paid only when the gateway captured exactly its total, in its
// currency, and only once.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
process.env.AREEBA_WEBHOOK_SECRET = 'test-notification-secret-0123456789'
process.env.NEXT_PUBLIC_SITE_URL ||= 'http://127.0.0.1:8787'

const stamp = `PAY${Date.now()}`
const KEYS = ['payment.areeba.merchantId', 'payment.areeba.merchantName', 'payment.areeba.apiPassword']
let db: any, webhook: typeof import('@/app/api/payments/areeba/webhook/route'), returnRoute: typeof import('@/app/api/payments/areeba/return/route'), payments: typeof import('@/lib/payments')
let saved: any[] = []
const realFetch = globalThis.fetch
const gateway = new Map<string, Record<string, unknown>>()
let n = 0

async function makeOrder() {
  const orderNumber = `${stamp}-${++n}`
  const order = await db.order.create({ data: { orderNumber, email: 'buyer@example.com', status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'CARD', fulfillmentStatus: 'UNFULFILLED', currency: 'USD', subtotal: 4500, grandTotal: 4500, shippingAddressJson: '{}' } })
  const tx = await db.paymentTransaction.create({ data: { orderId: order.id, provider: 'areeba_mpgs', externalId: `SESSION-${orderNumber}`, status: 'pending', amount: 4500, currency: 'USD', rawJson: '{}' } })
  return { order, tx, orderNumber }
}
const notify = (orderNumber: string) => webhook.POST(new Request('http://127.0.0.1:8787/api/payments/areeba/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-notification-secret': process.env.AREEBA_WEBHOOK_SECRET!, 'x-forwarded-for': `10.0.0.${n}` }, body: JSON.stringify({ order: { id: orderNumber, status: 'CAPTURED', amount: 45, totalCapturedAmount: 45 } }) }))
const state = (id: string) => db.order.findUnique({ where: { id }, select: { status: true, paymentStatus: true } })
const reviewEvents = (id: string) => db.orderEvent.count({ where: { orderId: id, message: { startsWith: 'Card payment needs review' } } })
const audits = (id: string, action: string) => db.auditLog.count({ where: { entityId: id, action } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  payments = await import('@/lib/payments')
  webhook = await import('@/app/api/payments/areeba/webhook/route')
  returnRoute = await import('@/app/api/payments/areeba/return/route')
  const { encryptPaymentSecret } = await import('@/lib/payment-config')
  saved = await db.setting.findMany({ where: { key: { in: KEYS } } })
  for (const [key, value] of [['payment.areeba.merchantId', 'TESTMERCHANT'], ['payment.areeba.merchantName', 'Test'], ['payment.areeba.apiPassword', encryptPaymentSecret('not-a-real-password')]]) await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
  // The gateway: GET .../order/<orderNumber> answers what the test set for that order.
  globalThis.fetch = (async (input: any, init?: any) => {
    const href = String(input?.url ?? input)
    const m = href.match(/^https:\/\/epayment\.areeba\.com\/api\/rest\/version\/\d+\/merchant\/TESTMERCHANT\/order\/([^/?]+)$/)
    if (m && (!init?.method || init.method === 'GET')) {
      const body = gateway.get(decodeURIComponent(m[1]))
      return new Response(JSON.stringify(body ?? { result: 'ERROR', error: { explanation: 'Unknown order' } }), { status: body ? 200 : 404, headers: { 'content-type': 'application/json' } })
    }
    if (href.startsWith('https://epayment.areeba.com')) throw new Error(`unexpected gateway call ${href}`)
    return realFetch(input, init)
  }) as typeof fetch
})

beforeEach(() => gateway.clear())

after(async () => {
  globalThis.fetch = realFetch
  const ids = (await db.order.findMany({ where: { orderNumber: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.auditLog.deleteMany({ where: { entityId: { in: ids } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.setting.deleteMany({ where: { key: { in: KEYS } } })
  for (const row of saved) await db.setting.create({ data: { key: row.key, value: row.value } })
  await db.$disconnect?.()
})

describe('Areeba: what marks an order paid', () => {
  it('AUTHORIZED (held, not captured): not paid, not cancelled, flagged once for staff', async () => {
    const { order, orderNumber } = await makeOrder()
    gateway.set(orderNumber, { status: 'AUTHORIZED', amount: 45, currency: 'USD', totalAuthorizedAmount: 45, totalCapturedAmount: 0 })
    assert.equal((await notify(orderNumber)).status, 200)
    assert.equal((await notify(orderNumber)).status, 200)
    assert.deepEqual(await state(order.id), { status: 'PENDING', paymentStatus: 'PENDING' })
    assert.equal(await reviewEvents(order.id), 1, 'one note, however many notifications')
    assert.equal(await audits(order.id, 'payment.needs_review'), 1)
  })

  it('PARTIALLY_CAPTURED: not paid', async () => {
    const { order, orderNumber } = await makeOrder()
    gateway.set(orderNumber, { status: 'PARTIALLY_CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 20 })
    await notify(orderNumber)
    assert.equal((await state(order.id)).paymentStatus, 'PENDING'); assert.equal(await reviewEvents(order.id), 1)
  })

  it('CAPTURED for another amount, or in another currency: not paid', async () => {
    const a = await makeOrder(); gateway.set(a.orderNumber, { status: 'CAPTURED', amount: 4.5, currency: 'USD', totalCapturedAmount: 4.5 })
    const b = await makeOrder(); gateway.set(b.orderNumber, { status: 'CAPTURED', amount: 45, currency: 'EUR', totalCapturedAmount: 45 })
    await notify(a.orderNumber); await notify(b.orderNumber)
    for (const o of [a, b]) { assert.equal((await state(o.order.id)).paymentStatus, 'PENDING'); assert.equal(await reviewEvents(o.order.id), 1) }
  })

  it('CAPTURED for exactly the total in USD: paid, once, however many notifications arrive at the same moment', async () => {
    const { order, orderNumber } = await makeOrder()
    gateway.set(orderNumber, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 })
    const answers = await Promise.all([notify(orderNumber), notify(orderNumber), notify(orderNumber)])
    assert.ok(answers.every(r => r.status === 200))
    assert.equal((await state(order.id)).paymentStatus, 'PAID')
    assert.equal(await audits(order.id, 'payment.paid'), 1, 'one paid transition')
    assert.equal(await reviewEvents(order.id), 0)
  })

  it('the body of a notification is never trusted: it says CAPTURED, the gateway says FAILED', async () => {
    const { order, orderNumber } = await makeOrder()
    gateway.set(orderNumber, { status: 'FAILED', amount: 45, currency: 'USD' })
    await notify(orderNumber)
    assert.deepEqual(await state(order.id), { status: 'CANCELLED', paymentStatus: 'FAILED' })
  })

  it('a notification without the secret is refused', async () => {
    const { order, orderNumber } = await makeOrder()
    gateway.set(orderNumber, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 })
    const res = await webhook.POST(new Request('http://127.0.0.1:8787/api/payments/areeba/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-notification-secret': 'wrong' }, body: JSON.stringify({ order: { id: orderNumber } }) }))
    assert.equal(res.status, 401)
    assert.equal((await state(order.id)).paymentStatus, 'PENDING')
  })

  it('with the secret set, the legacy URL token works only for a payment started in the last day (P1-C)', async () => {
    const byToken = (o: string, token: string) => webhook.POST(new Request(`http://127.0.0.1:8787/api/payments/areeba/webhook?token=${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${n}` }, body: JSON.stringify({ order: { id: o } }) }))
    const fresh = await makeOrder(); gateway.set(fresh.orderNumber, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 })
    assert.equal((await byToken(fresh.orderNumber, 'not-the-token')).status, 401)
    assert.equal((await byToken(fresh.orderNumber, payments.areebaWebhookToken())).status, 200)
    assert.equal((await state(fresh.order.id)).paymentStatus, 'PAID')
    const old = await makeOrder(); gateway.set(old.orderNumber, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 })
    await db.paymentTransaction.update({ where: { id: old.tx.id }, data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } })
    assert.equal((await byToken(old.orderNumber, payments.areebaWebhookToken())).status, 401)
    assert.equal((await state(old.order.id)).paymentStatus, 'PENDING')
    // The header still reconciles it.
    assert.equal((await notify(old.orderNumber)).status, 200)
    assert.equal((await state(old.order.id)).paymentStatus, 'PAID')
  })

  it('the shopper\'s return link: AUTHORIZED shows "pending", not paid; a captured total shows paid', async () => {
    const a = await makeOrder(); gateway.set(a.orderNumber, { status: 'AUTHORIZED', amount: 45, currency: 'USD', totalAuthorizedAmount: 45 })
    const back = (o: string) => returnRoute.GET(new Request(`http://127.0.0.1:8787/api/payments/areeba/return?order=${o}&token=${payments.paymentReturnToken(o)}`, { headers: { 'x-forwarded-for': '10.1.0.1' } }))
    const ra = await back(a.orderNumber)
    assert.match(ra.headers.get('location') || '', /pending/)
    assert.equal((await state(a.order.id)).paymentStatus, 'PENDING'); assert.equal(await reviewEvents(a.order.id), 1)
    const b = await makeOrder(); gateway.set(b.orderNumber, { status: 'CAPTURED', amount: 45, currency: 'USD', totalCapturedAmount: 45 })
    const rb = await back(b.orderNumber)
    assert.match(rb.headers.get('location') || '', /paid/)
    assert.equal((await state(b.order.id)).paymentStatus, 'PAID')
  })
})
