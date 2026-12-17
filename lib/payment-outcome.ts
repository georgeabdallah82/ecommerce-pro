import { db } from '@/lib/prisma'
import { audit } from '@/lib/audit'
import { releaseOrderReservations } from '@/lib/inventory'
import { redeemedGiftCard, restoreGiftCardBalance } from '@/lib/gift-cards'
import { sendOrderConfirmationEmail } from '@/lib/email'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { runInBackground } from '@/lib/background'
import { sendMetaPurchase } from '@/lib/meta-capi'

// What happens when the card gateway confirms an order paid or failed. Both the customer's
// return redirect and the gateway's webhook can deliver the same news, in either order, so
// the side effects live here once: each applies only on the transition, never twice. (The
// return route used to skip restoring coins/gift card on failure, and because it usually
// arrives first, the webhook then saw FAILED and skipped them too.)

export function parseCoinsUsed(rawJson: string | null) {
  if (!rawJson) return 0
  try {
    const parsed = JSON.parse(rawJson) as { coinsUsed?: unknown }
    return Number.isSafeInteger(parsed.coinsUsed) ? Math.max(0, Number(parsed.coinsUsed)) : 0
  } catch { return 0 }
}

type Source = 'return' | 'webhook' | 'expiry'
const RESOLVED = ['PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'] as any[]

// Gives back what an unpaid card checkout used -- the coupon use, redeemed coins and gift-card
// balance -- when the order dies without being paid (payment failed, or the reservation expired).
// Each step is keyed to the order, so running it again is harmless.
export async function restoreUnpaidCheckoutBenefits(tx: any, order: { id: string; orderNumber: string; userId: string | null; couponCode: string | null; grandTotal: number; paymentTransactions: Array<{ provider: string; rawJson: string | null }> }, reason: string) {
  if (order.couponCode) await tx.coupon.updateMany({ where: { code: order.couponCode, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } })
  const checkoutTx = order.paymentTransactions.filter(t => t.provider === 'checkout')
  const coinsUsed = parseCoinsUsed(checkoutTx[0]?.rawJson || null)
  if (coinsUsed > 0 && order.userId) {
    const reversalId = `coin_${order.orderNumber}_payment_failed_reversal`
    await tx.coinTransaction.upsert({ where: { id: reversalId }, create: { id: reversalId, userId: order.userId, amount: coinsUsed, type: 'REVERSAL', reason, referenceId: `coin-reversal:${order.orderNumber}:payment-failed` }, update: {} })
  }
  const redeemedGc = redeemedGiftCard(checkoutTx)
  if (redeemedGc) await restoreGiftCardBalance(tx, order.id, redeemedGc, order.grandTotal, order.grandTotal)
}

export async function markOnlinePaymentPaid(order: { id: string; orderNumber: string }, transactionId: string, source: Source) {
  let transitioned = false
  let afterCancel = false
  await db.$transaction(async tx => {
    // Claim the transition first, in one conditional write: when the return redirect and one or more webhook
    // notifications arrive at the same moment, PostgreSQL's row lock lets exactly one of them change the order,
    // so the confirmation email, the sale report and the webhook go out once. (Reading the status and then writing
    // let every one of them see "not paid yet".)
    const claimed = await tx.order.updateMany({ where: { id: order.id, paymentStatus: { not: 'PAID' } }, data: { paymentStatus: 'PAID' } })
    if (claimed.count === 1) {
      transitioned = true
      // The money arrived after the order was cancelled (the customer cancelled, or the unpaid
      // reservation expired while they were still on the bank's page): record the payment and
      // flag it on the order so staff refund it or re-open the order -- it used to be marked
      // paid silently, a cancelled order quietly holding the customer's money.
      const current = await tx.order.findUnique({ where: { id: order.id }, select: { status: true } })
      afterCancel = current?.status === 'CANCELLED'
      if (afterCancel) await tx.orderEvent.create({ data: { orderId: order.id, status: 'CANCELLED', message: 'Card payment received after this order was cancelled. Refund the customer, or contact them to place it again.' } })
    }
    await tx.paymentTransaction.update({ where: { id: transactionId }, data: { status: 'paid' } })
  })
  if (!transitioned) return false
  await audit(null, afterCancel ? 'payment.paid_after_cancel' : 'payment.paid', 'Order', order.id, { provider: 'areeba_mpgs', orderNumber: order.orderNumber, source })
  if (afterCancel) return true
  runInBackground(sendOrderConfirmationEmail(order.id).catch(error => console.error('[email] order confirmation failed', error)))
  runInBackground(sendMetaPurchase(order.id))
  runInBackground(dispatchWebhookEvent('order.updated', { id: order.id, orderNumber: order.orderNumber, paymentStatus: 'PAID' }).catch(error => console.error('[webhook] order.updated dispatch failed', error)))
  return true
}

export async function markOnlinePaymentFailed(order: { id: string; orderNumber: string }, transactionId: string, source: Source) {
  let transitioned = false
  await db.$transaction(async tx => {
    const current = await tx.order.findUnique({
      where: { id: order.id },
      select: {
        paymentStatus: true,
        status: true,
        couponCode: true,
        userId: true,
        orderNumber: true,
        grandTotal: true,
        paymentTransactions: { where: { provider: 'checkout' }, select: { provider: true, rawJson: true }, orderBy: { createdAt: 'asc' }, take: 1 },
      },
    })
    if (!current || RESOLVED.includes(current.paymentStatus)) return
    // Claim the cancellation first, in one conditional write, so only one of several notifications arriving at the
    // same moment gives back the stock, the coupon, the coins and the gift card. (Reading then writing let each of
    // them see an open order and give everything back again.)
    const claimed = await tx.order.updateMany({ where: { id: order.id, paymentStatus: { notIn: RESOLVED }, status: { not: 'CANCELLED' } }, data: { paymentStatus: 'FAILED', status: 'CANCELLED' } })
    if (claimed.count !== 1) {
      // Already cancelled (by the customer, staff, the expired-reservation job or another notification), which gave
      // back the coupon, coins and gift card itself -- only record the failed payment, or
      // they'd be given back a second time.
      await tx.order.updateMany({ where: { id: order.id, paymentStatus: { notIn: RESOLVED } }, data: { paymentStatus: 'FAILED' } })
      await tx.paymentTransaction.update({ where: { id: transactionId }, data: { status: 'failed' } })
      return
    }
    await tx.orderEvent.create({ data: { orderId: order.id, status: 'CANCELLED', message: 'Online payment failed.' } })
    await releaseOrderReservations(tx, order.id, 'Online payment failed')
    await restoreUnpaidCheckoutBenefits(tx, { id: order.id, orderNumber: current.orderNumber, userId: current.userId, couponCode: current.couponCode, grandTotal: current.grandTotal, paymentTransactions: current.paymentTransactions }, 'Failed payment coin restoration')
    await tx.paymentTransaction.update({ where: { id: transactionId }, data: { status: 'failed' } })
    transitioned = true
  }, { requireTransaction: true } as any)
  if (!transitioned) return false
  await audit(null, 'payment.failed', 'Order', order.id, { provider: 'areeba_mpgs', orderNumber: order.orderNumber, source })
  runInBackground(dispatchWebhookEvent('order.updated', { id: order.id, orderNumber: order.orderNumber, paymentStatus: 'FAILED' }).catch(error => console.error('[webhook] order.updated dispatch failed', error)))
  return true
}

// The gateway holds or took money that does not match the order (authorized only, partly captured, another amount or
// currency): the order is NOT marked paid and NOT cancelled automatically; staff see why on the order and decide
// (capture, refund or void in the gateway). Once per reason: notifications repeat.
export async function flagPaymentForReview(order: { id: string; orderNumber: string }, reason: string, source: Source) {
  const message = `Card payment needs review: ${reason}. It was not marked paid. Check it in the payment gateway, then refund, capture or cancel.`.slice(0, 500)
  const existing = await db.orderEvent.findFirst({ where: { orderId: order.id, message }, select: { id: true } })
  if (existing) return false
  const current = await db.order.findUnique({ where: { id: order.id }, select: { status: true } })
  await db.orderEvent.create({ data: { orderId: order.id, status: current?.status ?? 'PENDING', message } })
  await audit(null, 'payment.needs_review', 'Order', order.id, { provider: 'areeba_mpgs', orderNumber: order.orderNumber, source, reason })
  return true
}

