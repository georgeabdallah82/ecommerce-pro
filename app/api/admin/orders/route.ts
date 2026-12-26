import { getStoreTimezone } from '@/lib/store-timezone'
import { addCalendarDays, zonedMidnight } from '@/lib/admin-datetime'
import { approvalGate } from '@/lib/approvals'
import { routeError } from '@/lib/api-error'
import { db } from '@/lib/prisma'
import { requirePermission, assertRecentSignIn } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { audit } from '@/lib/audit'
import { canTransitionOrder, canTransitionPayment, collectsCashOnDelivery, fulfillmentForStatus } from '@/lib/orders'
import { fulfillOrderStock, releaseOrderReservations, pickMajorityLocation, restockShippedOrder } from '@/lib/inventory'
import { remainingRefundable, pickRefundSource, creditWalletRefund, settleReturnRefund, type ReturnableOrder } from '@/lib/returns'
import { redeemedGiftCard, restoreGiftCardBalance } from '@/lib/gift-cards'
import { json } from '@/lib/utils'
import { dispatchWebhookEvent, dispatchInventoryUpdated } from '@/lib/webhooks'
import { sendFulfillmentEmail, sendPaymentReceivedEmail, issueAndNotifyGiftCardsForOrder } from '@/lib/email'
import { checkLowStockAlerts } from '@/lib/push'
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client'
import { runInBackground } from '@/lib/background'
import { whatsappOutcomeNote } from '@/lib/whatsapp-confirm'
import { publicUserSelect } from '@/lib/user-public'
import { safeHttpUrl } from '@/lib/safe-url'
import { orderCounts } from '@/lib/order-counts'
import { withRisk } from '@/lib/order-risk'
import { getStoreIdentity } from '@/lib/store-identity'
import { userError } from '@/lib/user-error'
import { sendOrderWhatsApp, whatsappUpdateForStatus } from '@/lib/whatsapp-cloud'
import { requestOrigin } from '@/lib/site-url'

const ORDER_UPDATE_CONFLICT_MESSAGE = 'This order was just modified — please retry.'

// Mirrors the identically-shaped helper in app/api/account/orders/[orderNumber]/cancel/route.ts --
// coins redeemed at checkout are only ever recorded inline on the checkout PaymentTransaction's
// rawJson (no separate ledger to query), so reading them back means parsing that same blob.
function redeemedCancelCoins(paymentTransactions: Array<{ provider: string; rawJson: string | null }>) {
  const checkout = paymentTransactions.find(t => t.provider === 'checkout' && t.rawJson)
  if (!checkout?.rawJson) return 0
  try {
    const parsed = JSON.parse(checkout.rawJson) as { coinsUsed?: unknown }
    return Number.isSafeInteger(parsed.coinsUsed) ? Math.max(0, Number(parsed.coinsUsed)) : 0
  } catch { return 0 }
}

const ORDER_STATUSES = new Set(Object.values(OrderStatus))
const PAYMENT_STATUSES = new Set(Object.values(PaymentStatus))

export async function GET(req: Request) {
  try {
    await requirePermission('orders.view')
    const sp = new URL(req.url).searchParams
    // One status, or several separated by commas (the list's "To prepare" view is
    // CONFIRMED,PROCESSING).
    const statuses = (sp.get('status') || '').split(',').map(x => x.trim()).filter(Boolean)
    const q = sp.get('q')?.trim()
    const requestedPage = Number(sp.get('page') || 1)
    const requestedLimit = Number(sp.get('limit') || 50)
    const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1
    const limit = Number.isFinite(requestedLimit) ? Math.min(200, Math.max(1, Math.floor(requestedLimit))) : 50
    if (statuses.some(x => !ORDER_STATUSES.has(x as OrderStatus))) return json({ error: 'Invalid order status' }, { status: 400 })
    // Guests' names and cities are only in the delivery address they typed, so it is searched too.
    // Each word must match somewhere: "Rana Haddad" finds the first and last name, which the
    // address keeps apart, and "Rana Beirut" narrows to Rana's orders going to Beirut.
    const words = (q || '').split(/\s+/).filter(Boolean).slice(0, 5)
    const wordMatch = (word: string) => ({ OR: [{ orderNumber: { contains: word, mode: 'insensitive' as const } }, { email: { contains: word, mode: 'insensitive' as const } }, { phone: { contains: word, mode: 'insensitive' as const } }, { shippingAddressJson: { contains: word, mode: 'insensitive' as const } }, { user: { is: { name: { contains: word, mode: 'insensitive' as const } } } }] })
    const search = words.length === 1 ? wordMatch(words[0]) : words.length ? { AND: words.map(wordMatch) } : {}
    // ?day=YYYY-MM-DD: orders placed on that day in the store's timezone (the Home revenue chart links here).
    const day = sp.get('day') || ''
    if (day && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) return json({ error: 'Invalid day' }, { status: 400 })
    const timezone = day ? await getStoreTimezone() : ''
    const onDay = day ? { createdAt: { gte: zonedMidnight(day, timezone), lt: zonedMidnight(addCalendarDays(day, 1), timezone) } } : {}
    const where = { ...search, ...onDay, ...(statuses.length === 1 ? { status: statuses[0] as OrderStatus } : statuses.length ? { status: { in: statuses as OrderStatus[] } } : {}) }
    const [rows, total, byStatus] = await Promise.all([
      db.order.findMany({ where, include: { user: { select: publicUserSelect }, items: true }, orderBy: { createdAt: 'desc' }, skip: (page-1)*limit, take: limit }),
      db.order.count({ where }),
      // How many orders each view holds (with the same search), for the list's view buttons.
      sp.get('counts') === '1' ? orderCounts(search) : Promise.resolve(null),
    ])
    return json({ rows: await withRisk(rows, (await getStoreIdentity()).country), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total/limit)) }, ...(byStatus ? { counts: byStatus } : {}) })
  } catch (e) {
    return routeError(e, 'Forbidden', 403)
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requirePermission('orders.manage')
    const body = await req.json()
    const orderId = String(body.id || '').trim()
    if (!orderId) return json({ error: 'Order id is required' }, { status: 400 })

    const noteBody = typeof body.addNote === 'string' ? body.addNote.trim().slice(0, 5000) : ''
    if (noteBody) {
      const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true } })
      if (!order) return json({ error: 'Order not found' }, { status: 404 })
      const note = await db.orderNote.create({ data: { orderId: order.id, userId: actor.id, body: noteBody }, include: { user: { select: publicUserSelect } } })
      await audit(actor.id, 'order.note_added', 'Order', order.id, { noteId: note.id })
      return json({ note }, { status: 201 })
    }

    // What the customer said on WhatsApp: a staff note plus a timeline entry. It never changes the
    // order's status -- staff confirm or cancel the order themselves (lib/whatsapp-confirm.ts).
    if (typeof body.whatsappOutcome === 'string') {
      const text = whatsappOutcomeNote(body.whatsappOutcome, typeof body.detail === 'string' ? body.detail : '')
      if (!text) return json({ error: 'Unknown WhatsApp answer' }, { status: 400 })
      const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, status: true } })
      if (!order) return json({ error: 'Order not found' }, { status: 404 })
      const note = await db.orderNote.create({ data: { orderId: order.id, userId: actor.id, body: text }, include: { user: { select: publicUserSelect } } })
      const event = await db.orderEvent.create({ data: { orderId: order.id, status: order.status, message: `WhatsApp: ${text} (recorded by ${actor.name || 'staff'})` } })
      await audit(actor.id, 'order.whatsapp_outcome', 'Order', order.id, { outcome: body.whatsappOutcome })
      return json({ note, event }, { status: 201 })
    }

    const requestedStatus = typeof body.status === 'string' && body.status ? body.status as OrderStatus : undefined
    const requestedPayment = typeof body.paymentStatus === 'string' && body.paymentStatus ? body.paymentStatus as PaymentStatus : undefined
    if (requestedStatus && !ORDER_STATUSES.has(requestedStatus)) return json({ error: 'Invalid order status' }, { status: 400 })
    if (requestedPayment && !PAYMENT_STATUSES.has(requestedPayment)) return json({ error: 'Invalid payment status' }, { status: 400 })
    if (requestedPayment === PaymentStatus.REFUNDED || requestedPayment === PaymentStatus.PARTIALLY_REFUNDED) return json({ error: 'Use the refund/return workflow to create a refund transaction' }, { status: 400 })
    if (requestedStatus === OrderStatus.REFUNDED) return json({ error: 'Use the refund/return workflow to create a refund transaction' }, { status: 400 })

    const detailsPatch: Record<string, unknown> = {}
    if (body.email !== undefined) {
      // Empty is allowed: customers who order on WhatsApp or by phone often have no email.
      const email = String(body.email || '').trim().toLowerCase().slice(0, 320)
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'That email address does not look right' }, { status: 400 })
      detailsPatch.email = email
    }
    if (body.phone !== undefined) detailsPatch.phone = String(body.phone || '').trim().slice(0, 80) || null
    if (body.shippingAddressJson !== undefined) {
      const value = String(body.shippingAddressJson || '').trim()
      if (!value) return json({ error: 'Shipping address is required' }, { status: 400 })
      try { JSON.parse(value) } catch { return json({ error: 'Shipping address must be valid JSON' }, { status: 400 }) }
      detailsPatch.shippingAddressJson = value.slice(0, 12000)
    }
    if (body.billingAddressJson !== undefined) {
      const value = String(body.billingAddressJson || '').trim()
      detailsPatch.billingAddressJson = value ? value.slice(0, 12000) : null
      if (value) { try { JSON.parse(value) } catch { return json({ error: 'Billing address must be valid JSON' }, { status: 400 }) } }
    }
    if (body.notes !== undefined) detailsPatch.notes = String(body.notes || '').trim().slice(0, 5000) || null
    if (body.trackingNumber !== undefined) detailsPatch.trackingNumber = String(body.trackingNumber || '').trim().slice(0, 120) || null
    // Carrier name and tracking URL aren't Order columns -- they're only meaningful attached to
    // the Fulfillment record a SHIPPED transition creates below, so they're read from the body
    // here but applied there, not folded into detailsPatch.
    const trackingCompany = body.trackingCompany !== undefined ? String(body.trackingCompany || '').trim().slice(0, 120) || null : null
    const trackingUrl = body.trackingUrl !== undefined ? String(body.trackingUrl || '').trim().slice(0, 500) || null : null
    if (trackingUrl && !safeHttpUrl(trackingUrl)) return json({ error: 'The tracking link must start with https:// or http://' }, { status: 400 })

    const hasOnlyDetails = Object.keys(detailsPatch).length > 0 && !requestedStatus && !requestedPayment
    const result = await db.$transaction(async tx => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, paymentTransactions: true } })
      if (!order) throw userError('Order not found')
      if (requestedStatus && !canTransitionOrder(order.status, requestedStatus)) throw userError(`Cannot change ${order.status} to ${requestedStatus}`)
      if (requestedPayment && !canTransitionPayment(order.paymentStatus, requestedPayment)) throw userError(`Cannot change payment status ${order.paymentStatus} to ${requestedPayment}`)
      const statusChanged = !!requestedStatus && requestedStatus !== order.status
      const paymentChanged = !!requestedPayment && requestedPayment !== order.paymentStatus
      const cancelling = requestedStatus === OrderStatus.CANCELLED && order.status !== OrderStatus.CANCELLED
      const fulfilling = requestedStatus === OrderStatus.SHIPPED && order.fulfillmentStatus !== 'FULFILLED'
      // Everything that can refuse the cancellation is checked before stock is touched: this
      // client runs the steps one by one (lib/prisma.ts), so refusing after releasing the
      // reservations used to leave a still-open order with no stock held for it.
      const refundableOrder = order as unknown as ReturnableOrder
      const cancelRefundable = cancelling && (order.paymentStatus === PaymentStatus.PAID || order.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED) ? remainingRefundable(refundableOrder) : 0
      if (cancelRefundable > 0) {
        // Cancelling a paid order moves money exactly like the dedicated refund/return
        // endpoints, which gate that on orders.refund specifically because orders.manage
        // (SUPPORT holds it without orders.refund) is a lower bar.
        if (!hasPermission(actor, 'orders.refund')) throw new Error('FORBIDDEN')
        // Moving money back needs a recent confirmation of the password or a 2-step code, as the refund route does (lib/reauth.ts).
        await assertRecentSignIn(actor)
        // The remaining-refundable figure is only a snapshot of paymentTransaction rows. Tie it
        // to an atomic conditional write on the order itself (bounded on the updatedAt we just
        // read) so a concurrent cancel/refund/return that read the same snapshot loses the race
        // here instead of both succeeding and together double-refunding.
        const guardedOrder = await tx.order.updateMany({ where: { id: order.id, updatedAt: order.updatedAt }, data: { updatedAt: new Date() } })
        if (guardedOrder.count !== 1) throw userError(ORDER_UPDATE_CONFLICT_MESSAGE, 409)
      }
      const returnedToSender = cancelling && order.status === OrderStatus.SHIPPED
      let restockedInventoryIds: string[] = []
      if (cancelling) {
        await releaseOrderReservations(tx, order.id, 'Order cancelled')
        if (returnedToSender) {
          restockedInventoryIds = await restockShippedOrder(tx, order.orderNumber)
          await tx.fulfillment.updateMany({ where: { orderId: order.id, status: { in: ['PENDING', 'PACKED', 'SHIPPED'] } }, data: { status: 'CANCELLED' } })
        }
      }
      const fulfilledInventoryIds = fulfilling ? await fulfillOrderStock(tx, order.id) : []

      // Cancelling a PAID (or partially-refunded) order leaves that money out of sync unless
      // it's reversed here -- mirrors how returns/order-edits handle a paid order's total
      // changing, except the whole remaining balance is refunded since the order is void.
      // Gift card / coin / coupon usage is unwound unconditionally on any cancellation (not
      // just paid ones), matching how the customer's own cancel route already restores them.
      let refundToSettle: { refundId: string; refundProvider: string; refundExternalId: string | null; amount: number } | null = null
      let cancelRefundAmount = 0
      let cancelRefundProvider: string | null = null
      if (cancelling) {
        if (cancelRefundable > 0) {
          const refundable = cancelRefundable
          const { refundProvider, refundExternalId } = pickRefundSource(refundableOrder)
          const refundStatus = refundProvider === 'manual' || refundProvider === 'wallet' ? 'refunded' : 'refund_pending'
          // Above the owner's refund limit this needs a manager's approval first (lib/approvals.ts).
          if (refundable > 0) await approvalGate(tx, actor, { kind: 'refund', entityId: order.id, amount: refundable, summary: `Refund ${(refundable / 100).toFixed(2)} ${order.currency} on order ${order.orderNumber} (order cancelled)` })
          const refund = await tx.paymentTransaction.create({ data: { orderId: order.id, provider: refundProvider, externalId: refundExternalId, status: refundStatus, amount: refundable, currency: order.currency, rawJson: JSON.stringify({ reason: 'Order cancelled by staff', actorId: actor.id }) } })
          if (refundStatus === 'refunded') {
            cancelRefundAmount = refundable
            cancelRefundProvider = refundProvider
            if (refundProvider === 'wallet') await creditWalletRefund(tx, { userId: order.userId, refundId: refund.id, amount: refundable, currency: order.currency })
          } else {
            refundToSettle = { refundId: refund.id, refundProvider, refundExternalId, amount: refundable }
          }
        }

        const redeemedGift = redeemedGiftCard(order.paymentTransactions)
        if (redeemedGift) await restoreGiftCardBalance(tx, order.id, redeemedGift, order.grandTotal, order.grandTotal)

        const coinsUsed = redeemedCancelCoins(order.paymentTransactions)
        if (coinsUsed > 0 && order.userId) {
          const reversalId = `coin_${order.id}_cancel_reversal`
          await tx.coinTransaction.upsert({ where: { id: reversalId }, create: { id: reversalId, userId: order.userId, amount: coinsUsed, type: 'REVERSAL', reason: 'Cancelled order coin restoration', referenceId: `coin-reversal:${order.orderNumber}` }, update: {} })
        }

        if (order.couponCode) {
          const coupon = await tx.coupon.findUnique({ where: { code: order.couponCode } })
          if (coupon) await tx.coupon.updateMany({ where: { id: coupon.id, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } })
        }
      }

      const codCollected = statusChanged && requestedStatus === OrderStatus.DELIVERED && !requestedPayment && collectsCashOnDelivery(order)
      const data: any = {
        ...detailsPatch,
        ...(statusChanged ? { status: requestedStatus, fulfillmentStatus: fulfillmentForStatus(requestedStatus!) } : {}),
        ...(paymentChanged ? { paymentStatus: requestedPayment } : {}),
        ...(codCollected ? { paymentStatus: PaymentStatus.PAID } : {}),
        // Delivered by one of the store's drivers (lib/drivers.ts): they now hold this cash.
        ...(codCollected && order.driverId ? { cashCollected: order.grandTotal } : {}),
        ...(cancelRefundAmount > 0 ? { paymentStatus: PaymentStatus.REFUNDED } : {}),
      }
      const returnMessage = returnedToSender ? ' Returned to sender: the shipped items were put back in stock.' : ''
      const cancelMessage = cancelRefundAmount > 0
        ? ` A ${(cancelRefundAmount / 100).toFixed(2)} ${order.currency} refund was issued${cancelRefundProvider === 'wallet' ? ' to the customer’s wallet' : ''}.`
        : refundToSettle ? ` A ${(refundToSettle.amount / 100).toFixed(2)} ${order.currency} refund is being processed.` : ''
      const updated = await tx.order.update({ where: { id: order.id }, data: { ...data, ...(statusChanged ? { events: { create: { status: requestedStatus!, message: `Order moved from ${order.status} to ${requestedStatus}.${returnMessage}${cancelMessage}${codCollected ? ' Cash collected on delivery — marked as paid.' : ''}` } } } : {}) } })
      // Recording a Fulfillment (with one line per order item) is how this "ship the whole
      // order" action leaves a real shipment record behind -- carrier/tracking-URL metadata a
      // customer-facing tracking page or a future partial-shipment flow can read, rather than
      // only ever living in Order.trackingNumber. Scoped to what this single-shipment action
      // already knows: it always covers every item on the order in one shipment.
      let fulfillment: { id: string } | null = null
      if (fulfilling) {
        // fulfillOrderStock (above) already picked which physical InventoryItem rows this
        // shipment's stock actually came out of -- reuse that instead of guessing, so the
        // shipment records which warehouse it must ship from rather than leaving Fulfillment's
        // locationId permanently null. Majority location wins when a line item's stock had to
        // be split across more than one (reserveStock now prefers a single location where
        // possible, so a split only happens when no one location had enough).
        const fulfillmentLocationId = fulfilledInventoryIds.length
          ? pickMajorityLocation(await tx.inventoryItem.findMany({ where: { id: { in: fulfilledInventoryIds } }, select: { locationId: true } }))
          : null
        fulfillment = await tx.fulfillment.create({
          data: {
            orderId: order.id, status: 'SHIPPED', shippedAt: new Date(),
            trackingNumber: (data.trackingNumber ?? order.trackingNumber) || null,
            trackingCompany, trackingUrl, locationId: fulfillmentLocationId,
          },
        })
        for (const item of order.items) {
          await tx.fulfillmentLine.create({ data: { fulfillmentId: fulfillment.id, orderItemId: item.id, productId: item.productId, variantId: item.variantId, quantity: item.quantity } })
        }
      }
      // Correcting a tracking number after the order has already shipped (a typo fix, or
      // adding a number that wasn't available at ship time) must also update the Fulfillment
      // record the "Shipments" panel and any tracking page actually read from, and tell the
      // customer -- the initial SHIPPED transition above already does both (Fulfillment.create
      // + sendFulfillmentEmail below). Without this, only Order.trackingNumber silently changed
      // and diverged from the Fulfillment row shown elsewhere on the same admin page. Scoped to
      // trackingNumber only (not carrier/URL): the admin UI's carrier/tracking-URL inputs are
      // only ever shown during the initial ship transition, so outside it those fields always
      // arrive blank and must not overwrite what was recorded at ship time.
      let trackingCorrection: { orderNumber: string; trackingNumber: string | null } | null = null
      if (!fulfilling && detailsPatch.trackingNumber !== undefined && detailsPatch.trackingNumber !== order.trackingNumber) {
        const [latestFulfillment] = await tx.fulfillment.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, take: 1 })
        if (latestFulfillment) {
          await tx.fulfillment.update({ where: { id: latestFulfillment.id }, data: { trackingNumber: detailsPatch.trackingNumber as string | null } })
          trackingCorrection = { orderNumber: order.orderNumber, trackingNumber: detailsPatch.trackingNumber as string | null }
        }
      }
      return { order, updated, statusChanged, paymentChanged: paymentChanged || codCollected, codCollected, hasOnlyDetails, fulfilledInventoryIds, restockedInventoryIds, fulfilling, fulfillmentId: fulfillment?.id, refundToSettle, cancelRefundAmount, trackingCorrection }
    }, { requireTransaction: true } as any)
    if (result.order.userId && result.statusChanged) {
      const body = result.cancelRefundAmount > 0
        ? `Your order is now cancelled. A ${(result.cancelRefundAmount / 100).toFixed(2)} ${result.updated.currency} refund has been issued.`
        : result.refundToSettle
          ? `Your order is now cancelled. A ${(result.refundToSettle.amount / 100).toFixed(2)} ${result.updated.currency} refund is being processed.`
          : `Your order is now ${result.updated.status.toLowerCase().replaceAll('_', ' ')}.`
      await db.notification.create({ data: { userId: result.order.userId, title: `Order ${result.order.orderNumber} updated`, body, type: result.cancelRefundAmount > 0 || result.refundToSettle ? 'ORDER_REFUND' : 'ORDER_STATUS' } })
    }
    if (result.fulfilling) runInBackground(sendFulfillmentEmail(result.order.id).catch(error => console.error('[email] fulfillment notification failed', error)))
    // The automatic WhatsApp message, for a customer who asked for updates at checkout (lib/whatsapp-cloud.ts).
    if (result.statusChanged && whatsappUpdateForStatus(result.updated.status)) {
      const origin = await requestOrigin()
      runInBackground(sendOrderWhatsApp(result.updated.id, result.updated.status, origin).catch(error => console.error('[whatsapp] order update failed', error)))
    }
    if (result.trackingCorrection && result.order.userId) {
      const body = result.trackingCorrection.trackingNumber
        ? `The tracking number for order ${result.trackingCorrection.orderNumber} was updated to ${result.trackingCorrection.trackingNumber}.`
        : `The tracking number for order ${result.trackingCorrection.orderNumber} was removed.`
      await db.notification.create({ data: { userId: result.order.userId, title: `Order ${result.trackingCorrection.orderNumber} tracking updated`, body, type: 'ORDER_STATUS' } })
    }
    // A gift-card product added via an order edit that increased the order's total is
    // deliberately never issued at edit-commit time (see app/api/admin/order-edits/[id]/route.ts)
    // since that additional amount is only a pending manual charge with no automatic payment
    // confirmation -- staff marking the order PAID here is that confirmation.
    if ((result.paymentChanged && requestedPayment === PaymentStatus.PAID) || result.codCollected) {
      runInBackground(issueAndNotifyGiftCardsForOrder(result.order.id).catch(error => console.error('[email] gift card issuance on payment confirmation failed', error)))
    }
    // A bank transfer marked as paid: tell the customer the money arrived (Settings > Email > Payment received).
    if (result.paymentChanged && requestedPayment === PaymentStatus.PAID && result.updated.paymentMethod === 'BANK_TRANSFER') {
      runInBackground(sendPaymentReceivedEmail(result.order.id).catch(error => console.error('[email] payment received notification failed', error)))
    }
    await audit(actor.id, 'order.updated', 'Order', result.order.id, { from: result.order.status, to: result.updated.status, paymentFrom: result.order.paymentStatus, paymentTo: result.updated.paymentStatus, statusChanged: result.statusChanged, paymentChanged: result.paymentChanged, detailsEdited: Object.keys(detailsPatch), fulfillmentId: result.fulfillmentId, cancelRefundAmount: result.cancelRefundAmount || undefined, cancelRefundPending: result.refundToSettle?.amount })
    if (result.statusChanged || result.paymentChanged) {
      const eventPayload = { id: result.updated.id, orderNumber: result.updated.orderNumber, status: result.updated.status, paymentStatus: result.updated.paymentStatus, fulfillmentStatus: result.updated.fulfillmentStatus }
      runInBackground(dispatchWebhookEvent('order.updated', eventPayload).catch(error => console.error('[webhook] order.updated dispatch failed', error)))
      if (result.statusChanged && (result.updated.status === OrderStatus.SHIPPED || result.updated.status === OrderStatus.DELIVERED)) {
        runInBackground(dispatchWebhookEvent('order.fulfilled', eventPayload).catch(error => console.error('[webhook] order.fulfilled dispatch failed', error)))
      }
    }
    dispatchInventoryUpdated([...result.fulfilledInventoryIds, ...result.restockedInventoryIds])
    if (result.fulfilledInventoryIds.length) runInBackground(checkLowStockAlerts(result.fulfilledInventoryIds).catch(error => console.error('[push] low stock alert failed', error)))

    if (result.refundToSettle && result.refundToSettle.refundProvider !== 'manual' && result.refundToSettle.refundProvider !== 'wallet') {
      const settled = await settleReturnRefund(actor.id, { orderId: result.updated.id, refundId: result.refundToSettle.refundId, refundProvider: result.refundToSettle.refundProvider, refundExternalId: result.refundToSettle.refundExternalId, amount: result.refundToSettle.amount, currency: result.updated.currency, auditAction: 'order.cancel_refund', keepOrderStatus: true })
      if (!settled.ok) return json({ order: result.updated, error: 'Order cancelled, but the gateway refund failed. The refund remains marked failed for admin retry.' }, { status: 502 })
      if (!settled.recorded) return json({ order: result.updated, cancelRefund: { amount: result.refundToSettle.amount, pending: true }, refundPending: true, message: 'The order is cancelled. Its refund is pending until the gateway confirms it.' }, { status: 202 })
    }
    const cancelRefund = result.cancelRefundAmount > 0
      ? { amount: result.cancelRefundAmount, pending: false }
      : result.refundToSettle ? { amount: result.refundToSettle.amount, pending: true } : null
    return json({ order: result.updated, cancelRefund })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unable to update order'
    if (message === ORDER_UPDATE_CONFLICT_MESSAGE || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034')) {
      return json({ error: ORDER_UPDATE_CONFLICT_MESSAGE }, { status: 409 })
    }
    return routeError(e, 'Unable to update order', 400)
  }
}
