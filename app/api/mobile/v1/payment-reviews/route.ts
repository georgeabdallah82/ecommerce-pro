import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const noStore = { 'Cache-Control': 'private, no-store' }
const REVIEW_PREFIX = 'Card payment needs review: '

// Card payments the gateway answered with something other than an exact capture (lib/payment-outcome.ts
// flagPaymentForReview): authorized only, partly captured, another amount or currency. The order was neither marked
// paid nor cancelled; staff check it in the gateway. Listed until the order is paid, refunded or cancelled. Read only.
export async function GET() {
  try {
    await requirePermission('orders.view')
    const events = await db.orderEvent.findMany({
      where: { message: { startsWith: REVIEW_PREFIX }, order: { status: { not: 'CANCELLED' }, paymentStatus: { notIn: ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { createdAt: true, message: true, order: { select: { id: true, orderNumber: true, grandTotal: true, currency: true, status: true, paymentStatus: true, email: true, createdAt: true } } },
    })
    // One row per order: its newest flag.
    const seen = new Set<string>()
    const rows = []
    for (const e of events) {
      if (seen.has(e.order.id)) continue
      seen.add(e.order.id)
      const reason = (e.message || '').slice(REVIEW_PREFIX.length).split('. It was not marked paid')[0]
      rows.push({ ...e.order, createdAt: e.order.createdAt.toISOString(), flaggedAt: e.createdAt.toISOString(), reason })
    }
    return json({ rows }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load payments to review', 400, noStore) }
}
