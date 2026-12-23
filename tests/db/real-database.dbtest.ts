import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Run against a real PostgreSQL (the PostgreSQL staging check, after migrations):
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// What the in-memory store cannot show: row locks, conditional updates and single-statement counters, under
// requests that really arrive at the same moment. Everything here makes its own rows (prefix DBT-<stamp>) and
// removes them afterwards. No real payment: the gateway's answer is stubbed at its HTTPS address.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
process.env.CRON_SECRET = 'db-test-cron-secret'
process.env.AREEBA_WEBHOOK_SECRET = 'db-test-notification-secret'

const stamp = `DBT-${Date.now()}`
const gatewayAnswer = new Map<string, string>()
const realFetch = global.fetch
let db: any, limiter: typeof import('@/lib/rate-limit'), payments: typeof import('@/lib/payment-config'), twoStep: typeof import('@/lib/two-step')
let releaseJob: (req: Request) => Promise<Response>, webhook: (req: Request) => Promise<Response>, reseal: (req: Request) => Promise<Response>
let productId = ''
const savedSettings = new Map<string, string | null>()

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  limiter = await import('@/lib/rate-limit')
  payments = await import('@/lib/payment-config')
  twoStep = await import('@/lib/two-step')
  releaseJob = (await import('@/app/api/internal/release-expired-reservations/route')).POST
  webhook = (await import('@/app/api/payments/areeba/webhook/route')).POST
  reseal = (await import('@/app/api/internal/reseal-secrets/route')).POST
  productId = (await db.product.create({ data: { name: `${stamp} product`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 2500, status: 'ACTIVE' } })).id
  // Settings these tests write: remembered, and put back afterwards.
  for (const key of ['payment.areeba.merchantId', 'payment.areeba.apiPassword', 'tracking.metaCapiToken', 'whatsapp.cloud.accessToken'])
    savedSettings.set(key, (await db.setting.findUnique({ where: { key } }))?.value ?? null)
  await setSetting('payment.areeba.merchantId', 'DBTESTMERCHANT')
  await setSetting('payment.areeba.apiPassword', payments.encryptPaymentSecret('not-a-real-password'))
  global.fetch = (async (input: RequestInfo | URL) => {
    const target = new URL(String(input))
    assert.equal(target.hostname, 'epayment.areeba.com')
    const orderNumber = decodeURIComponent(target.pathname.split('/order/')[1] || '')
    return new Response(JSON.stringify({ order: { status: gatewayAnswer.get(orderNumber) || 'INITIATED', totalRefundedAmount: 0, ...(gatewayAnswer.get(orderNumber) === 'CAPTURED' ? { amount: 25, currency: 'USD', totalCapturedAmount: 25 } : {}) }, transaction: [] }), { status: 200 })
  }) as typeof fetch
  console.info = console.log = () => {}
})

after(async () => {
  global.fetch = realFetch
  const orders = await db.order.findMany({ where: { orderNumber: { startsWith: stamp } }, select: { id: true, orderNumber: true } })
  await db.inventoryMovement.deleteMany({ where: { referenceId: { in: orders.map((o: any) => o.orderNumber) } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: orders.map((o: any) => o.id) } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: orders.map((o: any) => o.id) } } })
  await db.order.deleteMany({ where: { id: { in: orders.map((o: any) => o.id) } } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { email: { startsWith: stamp.toLowerCase() } } })
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: stamp } } })
  for (const [key, value] of savedSettings) {
    if (value === null) await db.setting.deleteMany({ where: { key } })
    else await setSetting(key, value)
  }
  await db.$disconnect?.()
})

const setSetting = (key: string, value: string) => db.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
let orderSeq = 0
async function cardCheckout(minutesAgo: number) {
  const orderNumber = `${stamp}-${++orderSeq}`
  const createdAt = new Date(Date.now() - minutesAgo * 60_000)
  const order = await db.order.create({ data: { orderNumber, email: 'dbtest@example.com', status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod: 'CARD', subtotal: 2500, grandTotal: 2500, currency: 'USD', shippingAddressJson: '{}', createdAt, paymentTransactions: { create: [{ provider: 'checkout', status: 'created', amount: 2500, currency: 'USD' }, { provider: 'areeba_mpgs', status: 'pending', amount: 2500, currency: 'USD', externalId: `sess-${orderNumber}` }] } } })
  const stock = await db.inventoryItem.upsert({ where: { productId_variantId_locationId: { productId, variantId: null, locationId: null } }, create: { productId, quantity: 10, reserved: 1 }, update: { reserved: { increment: 1 } } }).catch(async () => {
    const existing = await db.inventoryItem.findFirst({ where: { productId, variantId: null, locationId: null } })
    return existing ? db.inventoryItem.update({ where: { id: existing.id }, data: { reserved: { increment: 1 } } }) : db.inventoryItem.create({ data: { productId, quantity: 10, reserved: 1 } })
  })
  await db.inventoryMovement.create({ data: { inventoryId: stock.id, type: 'SALE_RESERVATION', quantity: 1, reason: 'Checkout reservation', referenceId: orderNumber } })
  return { id: order.id, orderNumber, stockId: stock.id }
}
const runExpiry = () => releaseJob(new Request('http://db.test/api/internal/release-expired-reservations', { method: 'POST', headers: { authorization: 'Bearer db-test-cron-secret' } }))
const notify = (orderNumber: string) => webhook(new Request('http://db.test/api/payments/areeba/webhook', { method: 'POST', headers: { 'x-notification-secret': 'db-test-notification-secret', 'x-forwarded-for': '198.51.100.7' }, body: JSON.stringify({ order: { id: orderNumber } }) }))
const releases = async (orderNumber: string) => db.inventoryMovement.count({ where: { referenceId: orderNumber, type: 'SALE_RELEASE' } })

describe('PostgreSQL: rate limiting', () => {
  it('50 tries at the same moment from 50 "isolates": exactly the limit gets through, every try is counted', async () => {
    const key = `${stamp}:burst`
    const results = await Promise.all(Array.from({ length: 50 }, () => { limiter.clearRateLimit(key); return limiter.consumeDurableRateLimit(key, 7, 60_000, { failClosed: true }) }))
    assert.equal(results.filter(r => r.allowed).length, 7)
    assert.equal(results.filter(r => r.unavailable).length, 0)
    assert.equal((await db.rateLimitBucket.findUnique({ where: { key } }))?.count, 50)
  })
  it('an ended window restarts at 1', async () => {
    const key = `${stamp}:window`
    await limiter.consumeDurableRateLimit(key, 1, 60_000)
    await db.rateLimitBucket.update({ where: { key }, data: { resetAt: new Date(Date.now() - 1000) } })
    limiter.clearRateLimit(key)
    assert.equal((await limiter.consumeDurableRateLimit(key, 1, 60_000)).allowed, true)
    assert.equal((await db.rateLimitBucket.findUnique({ where: { key } }))?.count, 1)
  })
})

describe('PostgreSQL: expired card checkouts', () => {
  it('two expiry runs at the same moment release an abandoned checkout exactly once', async () => {
    const order = await cardCheckout(120)
    const [a, b] = await Promise.all([runExpiry(), runExpiry()])
    const released = (await a.json()).released + (await b.json()).released
    assert.ok(released >= 1)
    assert.equal((await db.order.findUnique({ where: { id: order.id } })).status, 'CANCELLED')
    assert.equal(await releases(order.orderNumber), 1)
  })
  it('never releases cash on delivery or bank transfer, and keeps a checkout the gateway reports paid', async () => {
    const paidLate = await cardCheckout(120)
    gatewayAnswer.set(paidLate.orderNumber, 'CAPTURED')
    const cod = await db.order.create({ data: { orderNumber: `${stamp}-cod`, email: 'dbtest@example.com', status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod: 'COD', subtotal: 1, grandTotal: 1, currency: 'USD', shippingAddressJson: '{}', createdAt: new Date(Date.now() - 7_200_000) } })
    await runExpiry()
    const kept = await db.order.findUnique({ where: { id: paidLate.id } })
    assert.equal(kept.paymentStatus, 'PAID')
    assert.equal(kept.status, 'PENDING')
    assert.equal(await releases(paidLate.orderNumber), 0)
    assert.equal((await db.order.findUnique({ where: { id: cod.id } })).status, 'PENDING')
  })
})

describe('PostgreSQL: payment notifications', () => {
  it('five "paid" notifications at once mark the order paid once', async () => {
    const order = await cardCheckout(5)
    gatewayAnswer.set(order.orderNumber, 'CAPTURED')
    const answers = await Promise.all(Array.from({ length: 5 }, () => notify(order.orderNumber)))
    assert.ok(answers.every(r => r.status === 200 || r.status === 409), answers.map(r => r.status).join(','))
    assert.equal((await db.order.findUnique({ where: { id: order.id } })).paymentStatus, 'PAID')
    const gateway = await db.paymentTransaction.findMany({ where: { orderId: order.id, provider: 'areeba_mpgs' } })
    assert.deepEqual(gateway.map((t: any) => t.status), ['paid'])
  })
  it('the paid step runs once however many reports race (one confirmation email, one sale report)', async () => {
    const { markOnlinePaymentPaid } = await import('@/lib/payment-outcome')
    const order = await cardCheckout(5)
    const tx = await db.paymentTransaction.findFirst({ where: { orderId: order.id, provider: 'areeba_mpgs' } })
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => markOnlinePaymentPaid(order, tx.id, i % 2 ? 'webhook' : 'return')))
    assert.equal(results.filter(Boolean).length, 1, `transitions: ${results.join(',')}`)
  })
  it('the failed step runs once however many reports race (stock, coupon and coins given back once)', async () => {
    const { markOnlinePaymentFailed } = await import('@/lib/payment-outcome')
    const order = await cardCheckout(5)
    const stockBefore = (await db.inventoryItem.findUnique({ where: { id: order.stockId } })).reserved
    const tx = await db.paymentTransaction.findFirst({ where: { orderId: order.id, provider: 'areeba_mpgs' } })
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => markOnlinePaymentFailed(order, tx.id, i % 2 ? 'webhook' : 'return')))
    assert.equal(results.filter(Boolean).length, 1, `transitions: ${results.join(',')}`)
    assert.equal(await releases(order.orderNumber), 1)
    assert.equal((await db.inventoryItem.findUnique({ where: { id: order.stockId } })).reserved, stockBefore - 1)
  })
  it('three "failed" notifications at once cancel the order and give the stock back once', async () => {
    const order = await cardCheckout(5)
    gatewayAnswer.set(order.orderNumber, 'FAILED')
    await Promise.all([notify(order.orderNumber), notify(order.orderNumber), notify(order.orderNumber)])
    const row = await db.order.findUnique({ where: { id: order.id } })
    assert.equal(row.paymentStatus, 'FAILED')
    assert.equal(row.status, 'CANCELLED')
    assert.equal(await releases(order.orderNumber), 1)
  })
})

describe('PostgreSQL: moving secrets to a new encryption key', () => {
  it('re-encrypts settings and two-step secrets, and they open with the new key alone', async () => {
    const KEY_A = 'a'.repeat(40), KEY_B = 'b'.repeat(40)
    delete process.env.DATA_ENCRYPTION_KEY; delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS
    await setSetting('tracking.metaCapiToken', await twoStep.sealSecret('meta-token'))        // old way (AUTH_SECRET)
    await setSetting('payment.areeba.apiPassword', payments.encryptPaymentSecret('gateway-pw'))
    process.env.DATA_ENCRYPTION_KEY = KEY_A
    await setSetting('whatsapp.cloud.accessToken', await twoStep.sealSecret('wa-token'))      // key A
    const staff = await db.user.create({ data: { name: 'DB test staff', passwordHash: 'not-a-usable-hash', email: `${stamp.toLowerCase()}-staff@example.com`, role: 'ADMIN', totpSecret: await twoStep.sealSecret('JBSWY3DPEHPK3PXP') } })
    process.env.DATA_ENCRYPTION_KEY = KEY_B
    process.env.DATA_ENCRYPTION_KEY_PREVIOUS = KEY_A
    const call = (q = '') => reseal(new Request(`http://db.test/api/internal/reseal-secrets${q}`, { method: 'POST', headers: { authorization: 'Bearer db-test-cron-secret' } }))
    const before = (await db.setting.findUnique({ where: { key: 'tracking.metaCapiToken' } })).value
    assert.equal((await (await call('?dryRun=1')).json()).settings.moved, 3)
    assert.equal((await db.setting.findUnique({ where: { key: 'tracking.metaCapiToken' } })).value, before, 'a dry run writes nothing')
    const run = await (await call()).json()
    assert.equal(run.settings.moved, 3)
    assert.ok(run.twoStep.moved >= 1)
    delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS
    process.env.AUTH_SECRET = 'a-rotated-auth-secret-0123456789abcdef'
    const value = async (key: string) => (await db.setting.findUnique({ where: { key } })).value
    assert.equal(await twoStep.openSecret(await value('tracking.metaCapiToken')), 'meta-token')
    assert.equal(await twoStep.openSecret(await value('whatsapp.cloud.accessToken')), 'wa-token')
    assert.equal(payments.decryptPaymentSecret(await value('payment.areeba.apiPassword')), 'gateway-pw')
    assert.equal(await twoStep.openSecret((await db.user.findUnique({ where: { id: staff.id } })).totpSecret), 'JBSWY3DPEHPK3PXP')
    assert.equal((await (await call()).json()).settings.moved, 0, 'a second run moves nothing')
    delete process.env.DATA_ENCRYPTION_KEY
  })
})
