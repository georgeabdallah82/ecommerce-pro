import { db } from '@/lib/prisma'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { clientIp } from '@/lib/request-ip'
import { areebaMpgsPaymentProvider, areebaWebhookSecret, areebaWebhookToken, webhookCallerFor } from '@/lib/payments'
import { reconcileGatewayRefunds } from '@/lib/refund-reconciliation'
import { flagPaymentForReview, markOnlinePaymentFailed, markOnlinePaymentPaid } from '@/lib/payment-outcome'
import { isInvoicePaymentRef, settleInvoicePayment } from '@/lib/invoice-online'

async function processPaymentNotification(orderNumber: string) {
  // A customer paying an invoice from its link (lib/invoice-online.ts): the gateway's order id is the attempt's own.
  if (isInvoicePaymentRef(orderNumber)) return !!(await settleInvoicePayment(orderNumber, 'webhook'))
  const order = await db.order.findUnique({ where: { orderNumber }, select: { id: true, orderNumber: true, grandTotal: true, currency: true, paymentStatus: true } })
  if (!order) return false
  if (await reconcileGatewayRefunds(order.id, order.orderNumber)) return true
  if (['REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)) return true

  const transaction = await db.paymentTransaction.findFirst({ where: { orderId: order.id, provider: 'areeba_mpgs', status: { in: ['pending', 'paid', 'failed'] } }, orderBy: { createdAt: 'desc' } })
  // A record can exist before its gateway session id is saved (lib/invoice-payment.ts saves the record first). The
  // gateway order, looked up by the order number, is what decides, so the session id is not needed here.
  if (!transaction || transaction.amount !== order.grandTotal || transaction.currency !== order.currency) return false
  // Paid only when the gateway captured exactly this order's total, in its currency (lib/payments.ts verifyGatewayPayment).
  const verdict = await areebaMpgsPaymentProvider.verifyPayment(orderNumber, { amount: order.grandTotal, currency: order.currency })
  if (verdict.status === 'paid') await markOnlinePaymentPaid(order, transaction.id, 'webhook')
  else if (verdict.status === 'failed') await markOnlinePaymentFailed(order, transaction.id, 'webhook')
  else if (verdict.status === 'review') await flagPaymentForReview(order, verdict.reason, 'webhook')
  return true
}

export const LEGACY_TOKEN_GRACE_MS = 24 * 60 * 60 * 1000
async function startedRecently(orderNumber: string) {
  if (isInvoicePaymentRef(orderNumber)) {
    const attempt = await db.invoicePayment.findUnique({ where: { gatewayRef: orderNumber }, select: { createdAt: true } })
    return !!attempt && Date.now() - attempt.createdAt.getTime() < LEGACY_TOKEN_GRACE_MS
  }
  const latest = await db.paymentTransaction.findFirst({ where: { order: { orderNumber }, provider: 'areeba_mpgs' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  return !!latest && Date.now() - latest.createdAt.getTime() < LEGACY_TOKEN_GRACE_MS
}

export async function POST(req: Request) {
  try {
    const limit = await consumeDurableRateLimit(`areeba-webhook:${clientIp(req.headers)}`, 60, 60 * 1000)
    if (!limit.allowed) return Response.json({ error: 'Too many webhook requests' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds), 'Cache-Control': 'no-store' } })
    const url = new URL(req.url)
    // The gateway's X-Notification-Secret header, or the token in the URL of an order placed before the switch (lib/payments.ts).
    const caller = webhookCallerFor({ header: req.headers.get('x-notification-secret'), urlToken: url.searchParams.get('token'), secret: areebaWebhookSecret(), expectedUrlToken: areebaWebhookToken() })
    if (!caller) {
      console.warn('[areeba-webhook] refused a notification: neither the secret header nor the URL token matched')
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    }
    console.info(caller === 'header' ? '[areeba-webhook] notification accepted by the secret header' : '[areeba-webhook] notification accepted by the legacy URL token')
    const contentLength = Number(req.headers.get('content-length') || 0)
    if (contentLength > 128 * 1024) return Response.json({ error: 'Webhook payload too large' }, { status: 413, headers: { 'Cache-Control': 'no-store' } })
    const rawBody = await req.text()
    if (rawBody.length > 128 * 1024) return Response.json({ error: 'Webhook payload too large' }, { status: 413, headers: { 'Cache-Control': 'no-store' } })
    const body = (() => { try { return JSON.parse(rawBody) } catch { return {} } })() as Record<string, any>
    const orderNumber = typeof body.order?.id === 'string' ? body.order.id.trim() : typeof body.orderId === 'string' ? body.orderId.trim() : ''
    if (!orderNumber || orderNumber.length > 100) return Response.json({ error: 'Invalid payment notification' }, { status: 400 })
    // Once AREEBA_WEBHOOK_SECRET is set, the URL token is only for payments started before the switch, still in
    // flight: the order's newest card record must be under a day old. After that only the header lets a call in, so
    // a token that ever leaked from an old notification URL opens nothing (docs/remediation-2026-12.md, P1-C).
    if (caller === 'url-token' && areebaWebhookSecret() && !(await startedRecently(orderNumber))) {
      console.warn('[areeba-webhook] refused a legacy URL token: the secret header is set and this payment is not in flight')
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    }
    const processed = await processPaymentNotification(orderNumber)
    if (!processed) return Response.json({ error: 'Payment notification could not be reconciled' }, { status: 409 })
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[areeba-webhook] processing failed', error instanceof Error ? error.message : error)
    return Response.json({ error: 'Webhook processing failed; retry required' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
