import { db } from '@/lib/prisma'
import { releaseOrderReservations } from '@/lib/inventory'
import { isInternalJobRequest } from '@/lib/internal-job'
import { areebaMpgsPaymentProvider } from '@/lib/payments'
import { flagPaymentForReview, markOnlinePaymentPaid, restoreUnpaidCheckoutBenefits } from '@/lib/payment-outcome'
import { OrderStatus, PaymentMethod, PaymentStatus } from '@prisma/client'

const RESERVATION_MINUTES = 30

// One JSON line per event, so Cloudflare's Workers logs can be filtered by job and outcome. Never order details
// beyond the order number, never error messages that could carry SQL or data: only the error's name.
function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) {
  const line = JSON.stringify({ job: 'release-expired-reservations', level, event, ...fields })
  if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line)
}
const errorName = (error: unknown) => (error instanceof Error ? error.name : typeof error)
// A card order sits at status: PENDING until staff manually confirm it (see lib/orders.ts's
// PENDING -> CONFIRMED transition) -- the payment gateway webhook/return handlers only ever
// flip paymentStatus to PAID, they never touch status. Without this exclusion, an order that
// was legitimately paid but is simply still awaiting that manual confirmation looked identical
// to an abandoned, never-paid checkout once RESERVATION_MINUTES had passed, so this cron
// force-cancelled it and released its stock back into inventory with no refund, no webhook,
// and no customer notification.
const RESOLVED_PAYMENT_STATUSES: PaymentStatus[] = [PaymentStatus.PAID, PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED]

// A card order the gateway did take payment for, whose notification never arrived: marked paid, not cancelled. Any
// other answer, or none (the gateway unreachable or not set up), lets the release go ahead; money that still arrives
// afterwards is flagged on the cancelled order for staff (lib/payment-outcome.ts).
// Money the gateway holds or took that does not match the order (lib/payments.ts verifyGatewayPayment, 'review'): the
// order is kept (not cancelled, its stock not released) and flagged for staff, who settle it in the gateway.
async function paidAtGateway(order: { id: string; orderNumber: string; grandTotal: number; currency: string }) {
  const transaction = await db.paymentTransaction.findFirst({ where: { orderId: order.id, provider: 'areeba_mpgs', status: { in: ['pending', 'created'] } }, orderBy: { createdAt: 'desc' } })
  if (!transaction) return false
  let verdict: { status: string; reason: string }
  try {
    verdict = await areebaMpgsPaymentProvider.verifyPayment(order.orderNumber, { amount: order.grandTotal, currency: order.currency })
  } catch {
    return false
  }
  if (verdict.status === 'review') { await flagPaymentForReview(order, verdict.reason, 'expiry'); return true }
  if (verdict.status !== 'paid') return false
  await markOnlinePaymentPaid(order, transaction.id, 'expiry')
  return true
}

// Run at the top of each hour by the Worker's cron (worker.ts), or by hand with the CRON_SECRET bearer
// (lib/internal-job.ts). It used to answer only a GET with that bearer, for the old host's scheduler, and nothing
// on Cloudflare called it: card checkouts left at the payment page kept their stock until staff cancelled them.
export async function POST(req: Request) {
  if (!isInternalJobRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const cutoff = new Date(Date.now() - RESERVATION_MINUTES * 60 * 1000)
  // Only online card checkouts hold stock while the customer is away at the payment page.
  // Cash on delivery and bank transfer orders are unpaid by design until the merchant collects
  // the money, so they must never expire here (they used to: every COD order not confirmed
  // within 30 minutes was cancelled and its stock released).
  const candidates = await db.order.findMany({ where: { status: OrderStatus.PENDING, paymentMethod: PaymentMethod.CARD, paymentStatus: { notIn: RESOLVED_PAYMENT_STATUSES }, createdAt: { lt: cutoff } }, select: { id: true, orderNumber: true, grandTotal: true, currency: true }, take: 100, orderBy: { createdAt: 'asc' } })

  let released = 0
  let failed = 0
  let paid = 0
  for (const candidate of candidates) {
    try {
      if (await paidAtGateway(candidate)) { paid += 1; continue }
    } catch (error) {
      failed += 1
      log('error', 'gateway-check-failed', { order: candidate.orderNumber, error: errorName(error) })
      continue
    }
    try {
      const didRelease = await db.$transaction(async tx => {
        const order = await tx.order.findUnique({ where: { id: candidate.id }, include: { paymentTransactions: true } })
        if (!order || order.status !== OrderStatus.PENDING || order.paymentMethod !== PaymentMethod.CARD || order.createdAt >= cutoff) return false
        if (RESOLVED_PAYMENT_STATUSES.includes(order.paymentStatus)) return false
        const isStorefrontCheckout = order.paymentTransactions.some(t => t.provider === 'checkout')
        if (!isStorefrontCheckout) return false
        const reservation = await tx.inventoryMovement.findFirst({ where: { referenceId: order.orderNumber, type: 'SALE_RESERVATION' } })
        if (!reservation) return false
        // Claim the order first, with a conditional update only one run can win: two runs at once (the hourly job and
        // a run by hand with the CRON_SECRET) both passed the checks above and could each give the stock back. The
        // second run's update waits for the first one's row lock, then matches nothing and stops here.
        const claimed = await tx.order.updateMany({
          where: { id: order.id, status: OrderStatus.PENDING, paymentMethod: PaymentMethod.CARD, paymentStatus: { notIn: RESOLVED_PAYMENT_STATUSES } },
          data: { status: OrderStatus.CANCELLED, fulfillmentStatus: 'UNFULFILLED' },
        })
        if (claimed.count !== 1) return false
        await tx.orderEvent.create({ data: { orderId: order.id, status: OrderStatus.CANCELLED, message: 'Checkout reservation expired.' } })
        await releaseOrderReservations(tx, order.id, 'Expired checkout reservation')
        // Like a failed payment: the customer gets back the coupon use, coins and gift-card
        // balance this unpaid checkout had taken (they used to be lost when it expired).
        await restoreUnpaidCheckoutBenefits(tx, order, 'Expired checkout coin restoration')
        return true
      }, { requireTransaction: true } as any)
      if (didRelease) released += 1
    } catch (error) {
      // Nothing was kept for this order (its release could not run as one transaction), so the next run tries it again.
      failed += 1
      log('error', 'release-failed', { order: candidate.orderNumber, error: errorName(error) })
    }
  }

  const result = { released, failed, paid, checked: candidates.length }
  log(failed ? 'error' : 'info', 'run', result)
  // A run where every order failed answers 500, so the cron run and the owner's job-failure alert (worker.ts) see it.
  return Response.json(result, { status: failed && !released && !paid ? 500 : 200 })
}

// The retired stand-alone cleanup Worker (workers/release-expired-reservations, removed) called this with GET every
// 30 minutes. The main Worker's cron (worker.ts) is the only scheduler now; a GET still arriving means that old
// Worker is deployed: say so plainly in the logs and to the caller, and do nothing.
export async function GET() {
  log('warn', 'legacy-scheduler', { hint: 'Delete the Cloudflare Worker "ecommerce-pro-release-expired-reservations"; the main Worker runs this job.' })
  return Response.json({ error: 'Gone: this job runs from the main Worker cron (POST). Delete the old ecommerce-pro-release-expired-reservations Worker.' }, { status: 410 })
}
