import { db } from '@/lib/prisma'
import { reserveStock } from '@/lib/inventory'
import { sendOrderConfirmationEmail } from '@/lib/email'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import type { PaymentMethod } from '@prisma/client'
import { nextOrderNumber } from '@/lib/order-number'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'

// Shared by the admin "Complete order" action (force-completes as COD, staff
// collects payment separately) and the customer-facing invoice payment flow
// (completes as CARD, then hands off to the configured online payment
// provider) -- both create the same real Order from the same draft contents,
// they only differ in which payment method the resulting order is tagged with.
export async function completeDraftOrder(draftId: string, paymentMethod: PaymentMethod = 'COD') {
  const draft = await db.draftOrder.findUnique({ where: { id: draftId }, include: { items: true } })
  if (!draft) throw userError('Draft order not found')
  if (draft.status === 'COMPLETED') throw userError('Draft order is already completed')
  if (draft.status === 'CANCELLED') throw userError('Cancelled draft order cannot be completed')

  const orderNumber = await nextOrderNumber()
  const productIds = [...new Set(draft.items.map(i => i.productId))]
  const products = await db.product.findMany({ where: { id: { in: productIds }, status: 'ACTIVE' }, include: { variants: true, inventory: true } })
  const byId = new Map(products.map(p => [p.id, p]))

  const order = await db.$transaction(async tx => {
    // Atomic conditional write, same pattern as every other money-moving mutation in this
    // codebase (refunds, inventory reservations): only one concurrent completion of this draft
    // can flip DRAFT/OPEN -> COMPLETED. Without this, two concurrent requests (a double-click,
    // or a slow request retried after a client-side timeout -- this endpoint has no idempotency
    // key) both pass the pre-transaction status check above and each reserve stock and create a
    // full real Order for the same draft.
    const guarded = await tx.draftOrder.updateMany({ where: { id: draftId, status: { in: ['DRAFT', 'OPEN'] } }, data: { status: 'COMPLETED' } })
    if (guarded.count !== 1) throw userError('Draft order is already completed or cancelled')

    for (const item of draft.items) {
      const product = byId.get(item.productId)
      if (!product) throw userError(`Product ${item.productId} is not available`)
      await reserveStock(tx, product, item.variantId, item.quantity, orderNumber)
    }
    const order = await tx.order.create({
      data: {
        orderNumber,
        userId: draft.customerId,
        email: draft.email,
        phone: draft.phone,
        subtotal: draft.subtotal,
        discountTotal: draft.discountTotal,
        shippingTotal: draft.shippingTotal,
        taxTotal: draft.taxTotal,
        grandTotal: draft.grandTotal,
        currency: draft.currency,
        paymentMethod,
        shippingAddressJson: draft.shippingAddressJson || JSON.stringify({}),
        billingAddressJson: draft.billingAddressJson,
        notes: draft.notes,
        status: 'PENDING',
        paymentStatus: 'UNPAID',
        fulfillmentStatus: 'UNFULFILLED',
        items: { create: draft.items.map(i => ({ productId: i.productId, variantId: i.variantId, name: i.name, sku: i.sku, quantity: i.quantity, unitPrice: i.unitPrice, totalPrice: i.totalPrice, unitCost: byId.get(i.productId)?.costPrice ?? null })) },
        events: { create: { status: 'PENDING', message: `Created from draft order ${draft.orderNumber}.` } },
        paymentTransactions: { create: { provider: 'manual', status: 'created', amount: draft.grandTotal, currency: draft.currency } },
      },
    })
    await tx.draftOrder.update({ where: { id: draftId }, data: { completedOrderId: order.id } })
    return order
  }, { requireTransaction: true } as any)

  if (paymentMethod !== 'CARD' || order.grandTotal === 0) {
    runInBackground(sendOrderConfirmationEmail(order.id).catch(error => console.error('[email] order confirmation failed', error)))
  }
  runInBackground(dispatchWebhookEvent('order.created', { id: order.id, orderNumber: order.orderNumber, email: order.email, grandTotal: order.grandTotal, currency: order.currency, status: order.status, paymentStatus: order.paymentStatus }).catch(error => console.error('[webhook] order.created dispatch failed', error)))

  return order
}
