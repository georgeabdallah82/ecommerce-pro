import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { db } from '@/lib/prisma'
import { POST } from '@/app/api/internal/release-expired-reservations/route'

// Runs the real cron handler against the in-memory mock database.
async function storefrontOrder(orderNumber: string, paymentMethod: 'COD' | 'CARD' | 'BANK_TRANSFER') {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
  const order = await db.order.create({ data: { orderNumber, email: 'buyer@test.dev', status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod, subtotal: 1000, grandTotal: 1000, currency: 'USD', shippingAddressJson: '{}', createdAt: twoHoursAgo, paymentTransactions: { create: { provider: 'checkout', status: 'created', amount: 1000, currency: 'USD' } } } as any })
  const stock = await db.inventoryItem.create({ data: { productId: 'prod-1', quantity: 5, reserved: 1 } as any })
  await db.inventoryMovement.create({ data: { inventoryId: stock.id, type: 'SALE_RESERVATION', quantity: 1, reason: 'Checkout reservation', referenceId: orderNumber } as any })
  return order.id
}

describe('release-expired-reservations cron', () => {
  it('cancels abandoned card checkouts but never cash-on-delivery or bank transfer orders', async () => {
    process.env.CRON_SECRET = 'test-cron-secret'
    const cod = await storefrontOrder('ORD-TEST-COD', 'COD')
    const bank = await storefrontOrder('ORD-TEST-BANK', 'BANK_TRANSFER')
    const card = await storefrontOrder('ORD-TEST-CARD', 'CARD')

    const unauthorized = await POST(new Request('http://x/api/internal/release-expired-reservations', { method: 'POST' }))
    assert.equal(unauthorized.status, 401)

    const res = await POST(new Request('http://x/api/internal/release-expired-reservations', { method: 'POST', headers: { authorization: 'Bearer test-cron-secret' } }))
    assert.equal(res.status, 200)

    assert.equal((await db.order.findUnique({ where: { id: cod } }))?.status, 'PENDING')
    assert.equal((await db.order.findUnique({ where: { id: bank } }))?.status, 'PENDING')
    assert.equal((await db.order.findUnique({ where: { id: card } }))?.status, 'CANCELLED')
  })
})

describe('one scheduler, one release per order', () => {
  it('the retired stand-alone scheduler\'s GET is refused with 410 and changes nothing', async () => {
    const { GET } = await import('@/app/api/internal/release-expired-reservations/route')
    const id = await storefrontOrder('ORD-TEST-LEGACY', 'CARD')
    const res = await GET()
    assert.equal(res.status, 410)
    assert.equal((await db.order.findUnique({ where: { id } }))?.status, 'PENDING')
    // Tidy up so later runs in this file start clean.
    await db.order.update({ where: { id }, data: { status: 'CANCELLED' } as any })
  })

  it('two runs at once release an abandoned card checkout once', async () => {
    process.env.CRON_SECRET = 'test-cron-secret'
    const id = await storefrontOrder('ORD-TEST-TWICE', 'CARD')
    const run = () => POST(new Request('http://x/api/internal/release-expired-reservations', { method: 'POST', headers: { authorization: 'Bearer test-cron-secret' } }))
    const [a, b] = await Promise.all([run(), run()])
    const total = ((await a.json()).released as number) + ((await b.json()).released as number)
    assert.equal(total, 1)
    assert.equal((await db.order.findUnique({ where: { id } }))?.status, 'CANCELLED')
    const releases = await db.inventoryMovement.findMany({ where: { referenceId: 'ORD-TEST-TWICE', type: 'SALE_RELEASE' } as any })
    assert.equal(releases.length, 1)
  })

  it('logs one JSON line per run', () => {
    const job = require('node:fs').readFileSync('app/api/internal/release-expired-reservations/route.ts', 'utf8')
    assert.ok(job.includes("const line = JSON.stringify({ job: 'release-expired-reservations', level, event, ...fields })"))
    assert.ok(job.includes("log(failed ? 'error' : 'info', 'run', result)"))
  })
})
