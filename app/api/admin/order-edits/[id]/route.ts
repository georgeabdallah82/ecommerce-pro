import { approvalGate } from '@/lib/approvals'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { requirePermission, assertRecentSignIn } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { reserveStock, releaseReservedQuantity } from '@/lib/inventory'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { remainingRefundable, hasPendingRefund, pickRefundSource, settleReturnRefund, creditWalletRefund, restoreCoinsForRefund, classifyOrderEditPaymentAdjustment, recomputeOrderEditTotals, type ReturnableOrder } from '@/lib/returns'
import { redeemedGiftCard, restoreGiftCardBalance } from '@/lib/gift-cards'
import { getTaxRatePercent } from '@/lib/pricing'
import { sendOrderEditEmail } from '@/lib/email'
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'
import { routeError } from '@/lib/api-error'

const ORDER_EDIT_ORDER_CONFLICT_MESSAGE = 'This order was just modified — please retry.'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('orderEdits.manage')
    const { id } = await params

    const order = await db.$transaction(async tx => {
      const edit = await tx.orderEdit.findUnique({ where: { id }, include: { items: true } })
      if (!edit) throw userError('Order edit not found', 404)
      if (edit.status !== 'OPEN') throw userError('Order edit is no longer open', 409)

      // Atomic conditional write, same pattern as completeDraftOrder (lib/draft-orders.ts) and
      // every other money-moving mutation in this codebase: only one concurrent commit of this
      // edit can flip OPEN -> COMMITTED. Without this, a double-click or a client retry both
      // pass the plain status check above and each reconcile inventory reservations and create a
      // refund/charge PaymentTransaction for the same edit. Done as the very first write, before
      // any inventory or payment side effect below, so a losing request aborts here instead of
      // partway through them.
      const guardedEdit = await tx.orderEdit.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'COMMITTED', committedAt: new Date() } })
      if (guardedEdit.count !== 1) throw userError('Order edit is no longer open', 409)

      const current = await tx.order.findUnique({ where: { id: edit.orderId }, include: { items: true, paymentTransactions: true } })
      if (!current) throw userError('Order not found', 404)
      if (['CANCELLED', 'REFUNDED'].includes(current.status)) throw userError('Cancelled or refunded orders cannot be edited')

      // Two separate OPEN OrderEdit drafts can exist for the same order (nothing prevents it at
      // creation time), so committing them concurrently both pass the checks above off the same
      // order snapshot. Tie that snapshot to an atomic conditional write (bounded on the
      // updatedAt just read) so the second commit loses the race here instead of overwriting the
      // first edit's subtotal/tax/total (a lost update) or issuing its own refund off a stale
      // grandTotal -- mirrors the same guard already used in app/api/admin/refunds/route.ts,
      // app/api/admin/returns/route.ts, app/api/admin/returns/[id]/route.ts, and the order
      // cancel path in app/api/admin/orders/route.ts.
      const guardedOrder = await tx.order.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data: { updatedAt: new Date() } })
      if (guardedOrder.count !== 1) throw userError(ORDER_EDIT_ORDER_CONFLICT_MESSAGE, 409)

      const oldMap = new Map(current.items.map(i => [i.id, i]))

      // Checkout reserves stock per line item; changing quantities here without touching that
      // reservation either leaves an order under-reserved (fulfillment later fails outright for
      // the whole order) or over-reserved (stock stays locked up forever once the order ships).
      // Reconcile the reservation pool for every product/variant whose net quantity changes
      // before writing the new item rows, so an edit that would oversell a product fails here
      // instead of silently corrupting inventory.
      const deltaByKey = new Map<string, { productId: string; variantId: string | null; delta: number }>()
      for (const item of edit.items) {
        const existing = item.orderItemId ? oldMap.get(item.orderItemId) : undefined
        const previousQty = existing ? existing.quantity : 0
        const nextQty = existing ? item.quantity : (item.quantity > 0 ? item.quantity : 0)
        const delta = nextQty - previousQty
        if (!delta) continue
        const key = `${item.productId}:${item.variantId || ''}`
        const entry = deltaByKey.get(key) || { productId: item.productId, variantId: item.variantId || null, delta: 0 }
        entry.delta += delta
        deltaByKey.set(key, entry)
      }
      if (deltaByKey.size) {
        const productIds = Array.from(new Set(Array.from(deltaByKey.values()).map(d => d.productId)))
        const products = await tx.product.findMany({ where: { id: { in: productIds } }, include: { inventory: true } })
        const productById = new Map(products.map((p: any) => [p.id, p]))
        for (const { productId, variantId, delta } of deltaByKey.values()) {
          const product = productById.get(productId)
          if (!product) continue
          if (delta > 0) await reserveStock(tx, product, variantId, delta, current.orderNumber)
          else await releaseReservedQuantity(tx, product, variantId, -delta, current.orderNumber)
        }
      }

      // A line added by the edit records what the product costs now, like every other sale (OrderItem.unitCost).
      const addedIds = [...new Set(edit.items.filter(i => !(i.orderItemId && oldMap.has(i.orderItemId)) && i.quantity > 0).map(i => i.productId))]
      const addedCost = new Map((addedIds.length ? await tx.product.findMany({ where: { id: { in: addedIds } }, select: { id: true, costPrice: true } }) : []).map(p => [p.id, p.costPrice]))
      for (const item of edit.items) {
        if (item.orderItemId && oldMap.has(item.orderItemId)) {
          await tx.orderItem.update({ where: { id: item.orderItemId }, data: { quantity: item.quantity, unitPrice: item.unitPrice, totalPrice: item.totalPrice } })
        } else if (item.quantity > 0) {
          await tx.orderItem.create({ data: { orderId: current.id, productId: item.productId, variantId: item.variantId, name: 'Edited item', sku: 'EDITED', quantity: item.quantity, unitPrice: item.unitPrice, totalPrice: item.totalPrice, unitCost: addedCost.get(item.productId) ?? null } })
        }
      }

      const allItems = await tx.orderItem.findMany({ where: { orderId: current.id }, select: { productId: true, totalPrice: true } })
      const nextSubtotal = Math.max(0, allItems.reduce((sum, item) => sum + item.totalPrice, 0))
      const delta = nextSubtotal - current.subtotal

      const productIds = Array.from(new Set(allItems.map(item => item.productId)))
      const products = productIds.length ? await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, taxable: true } }) : []
      const taxableById = new Map(products.map(p => [p.id, p.taxable]))
      const nextTaxableSubtotal = allItems.reduce((sum, item) => sum + (taxableById.get(item.productId) !== false ? item.totalPrice : 0), 0)
      let shippingCountry: string | undefined
      try { shippingCountry = (JSON.parse(current.shippingAddressJson) as { country?: string })?.country } catch { shippingCountry = undefined }
      const taxRate = await getTaxRatePercent(shippingCountry)
      const { taxTotal: nextTaxTotal, grandTotal: nextGrand } = recomputeOrderEditTotals({ nextSubtotal, nextTaxableSubtotal, discountTotal: current.discountTotal, shippingTotal: current.shippingTotal, taxRatePercent: taxRate })
      const grandDelta = nextGrand - current.grandTotal

      // An edit that changes the total on an order that's already been paid leaves money out
      // of sync unless it's recorded here -- mirrors how app/api/admin/returns/route.ts handles
      // the same "order total just changed on a paid order" situation. A decrease creates a
      // refund (settled through the gateway the same way a return's refund is); an increase has
      // no automatic re-charge mechanism, so it's recorded as a pending PaymentTransaction the
      // Payment section on the order detail page will surface for staff to collect manually.
      const paymentAdjustment = classifyOrderEditPaymentAdjustment(current.paymentStatus, grandDelta)
      let paymentUpdate: { paymentStatus?: PaymentStatus; status?: OrderStatus } = {}
      let refundToSettle: { refundId: string; refundProvider: string; refundExternalId: string | null; amount: number } | null = null
      if (paymentAdjustment?.type === 'refund') {
        // Lowering a paid order refunds the difference: the same rule as a refund (docs/remediation-2026-12.md). Editing
        // orders alone (orderEdits.manage) used to be enough to send money back.
        if (!hasPermission(actor, 'orders.refund')) throw userError('Lowering this paid order refunds the customer, which needs the refund permission.', 403)
        await assertRecentSignIn(actor)
        const refundableOrder = current as unknown as ReturnableOrder
        if (hasPendingRefund(refundableOrder)) throw userError('A refund is already in progress for this order')
        const refundable = remainingRefundable(refundableOrder)
        if (paymentAdjustment.amount > refundable) throw userError('Order total after this edit would be less than the amount already refunded')
        const { refundProvider, refundExternalId } = pickRefundSource(refundableOrder)
        const refundStatus = refundProvider === 'manual' || refundProvider === 'wallet' ? 'refunded' : 'refund_pending'
        // Above the owner's refund limit this needs a manager's approval first (lib/approvals.ts).
        if (paymentAdjustment.amount > 0) await approvalGate(tx, actor, { kind: 'refund', entityId: current.id, amount: paymentAdjustment.amount, summary: `Refund ${(paymentAdjustment.amount / 100).toFixed(2)} ${current.currency} on order ${current.orderNumber} (order edit)` })
        const refund = await tx.paymentTransaction.create({ data: { orderId: current.id, provider: refundProvider, externalId: refundExternalId, status: refundStatus, amount: paymentAdjustment.amount, currency: current.currency, rawJson: JSON.stringify({ orderEditId: id, reason: 'Order edit reduced total', actorId: actor.id }) } })
        if (refundStatus === 'refunded') {
          if (refundProvider === 'wallet') await creditWalletRefund(tx, { userId: current.userId, refundId: refund.id, amount: paymentAdjustment.amount, currency: current.currency })
          const refundedTotal = refundableOrder.grandTotal - refundable + paymentAdjustment.amount
          paymentUpdate.paymentStatus = refundedTotal >= nextGrand ? 'REFUNDED' : 'PARTIALLY_REFUNDED'
          paymentUpdate.status = paymentUpdate.paymentStatus === 'REFUNDED' ? 'REFUNDED' : current.status
          // Proportioned against the order's post-edit total (nextGrand), not its pre-edit
          // total, matching the paymentStatus check just above -- the edit already changed
          // what "fully refunded" means for this order.
          await restoreCoinsForRefund(tx, { order: { ...refundableOrder, grandTotal: nextGrand }, successfulRefunds: refundedTotal, refundId: refund.id })
          const redeemedGift = redeemedGiftCard(refundableOrder.paymentTransactions)
          if (redeemedGift) await restoreGiftCardBalance(tx, current.id, redeemedGift, refundedTotal, nextGrand)
        } else {
          refundToSettle = { refundId: refund.id, refundProvider, refundExternalId, amount: paymentAdjustment.amount }
        }
      } else if (paymentAdjustment?.type === 'charge') {
        await tx.paymentTransaction.create({ data: { orderId: current.id, provider: 'manual', externalId: null, status: 'pending', amount: paymentAdjustment.amount, currency: current.currency, rawJson: JSON.stringify({ orderEditId: id, reason: 'Order edit increased total; additional payment required', actorId: actor.id }) } })
      }

      const updated = await tx.order.update({ where: { id: current.id }, data: { subtotal: nextSubtotal, taxTotal: nextTaxTotal, grandTotal: nextGrand, ...paymentUpdate } })
      await tx.orderEvent.create({ data: { orderId: current.id, status: current.status, message: `Order edited by ${actor.name}.${paymentAdjustment?.type === 'refund' ? ` A refund of ${paymentAdjustment.amount} ${current.currency} is owed.` : paymentAdjustment?.type === 'charge' ? ` An additional ${paymentAdjustment.amount} ${current.currency} is due.` : ''}` } })
      await tx.orderEdit.update({ where: { id }, data: { subtotalAfter: nextSubtotal, deltaTotal: delta } })
      return { updated, refundToSettle, paymentAdjustment, userId: current.userId }
    }, { requireTransaction: true } as any)

    runInBackground(dispatchWebhookEvent('order.updated', { id: order.updated.id, orderNumber: order.updated.orderNumber, status: order.updated.status, paymentStatus: order.updated.paymentStatus }).catch(error => console.error('[webhook] order.updated dispatch failed', error)))

    // Every other flow that moves money on a paid order (returns, gift cards, fulfillment)
    // notifies the customer -- an order edit that just issued a refund or created a charge the
    // customer now owes was silently skipping that, leaving them to find out only by checking
    // their account later.
    if (order.userId) {
      try {
        const body = order.paymentAdjustment?.type === 'refund'
          ? `A refund of ${(order.paymentAdjustment.amount / 100).toFixed(2)} ${order.updated.currency} was issued for your order ${order.updated.orderNumber}.`
          : order.paymentAdjustment?.type === 'charge'
            ? `Your order ${order.updated.orderNumber} was updated and now requires an additional payment of ${(order.paymentAdjustment.amount / 100).toFixed(2)} ${order.updated.currency}.`
            : `Your order ${order.updated.orderNumber} was updated by our team.`
        await db.notification.create({ data: { userId: order.userId, title: `Order ${order.updated.orderNumber} updated`, body, type: order.paymentAdjustment?.type === 'refund' ? 'ORDER_REFUND' : 'ORDER_STATUS' } })
      } catch {
        // Notification delivery must never make a committed order edit retryable.
      }
    }
    // A gift-card product this edit added should only be issued once it's actually been paid
    // for -- an edit that leaves the order owing more money (a pending manual charge with no
    // automatic confirmation) defers issuance until that payment is later confirmed (see
    // issueAndNotifyGiftCardsForOrder, called from the order PATCH route when staff mark it PAID).
    runInBackground(sendOrderEditEmail(order.updated.id, order.paymentAdjustment, order.paymentAdjustment?.type !== 'charge').catch(error => console.error('[email] order edit email failed', error)))

    if (order.refundToSettle && order.refundToSettle.refundProvider !== 'manual' && order.refundToSettle.refundProvider !== 'wallet') {
      const settled = await settleReturnRefund(actor.id, { orderId: order.updated.id, refundId: order.refundToSettle.refundId, refundProvider: order.refundToSettle.refundProvider, refundExternalId: order.refundToSettle.refundExternalId, amount: order.refundToSettle.amount, currency: order.updated.currency, auditAction: 'order.edit_refund' })
      if (!settled.ok) {
        await audit(actor.id, 'order_edit.committed', 'OrderEdit', id, { orderId: order.updated.id, newSubtotal: order.updated.subtotal, newTotal: order.updated.grandTotal })
        return json({ order: order.updated, error: 'Order edit committed, but the gateway refund failed. The refund remains marked failed for admin retry.' }, { status: 502 })
      }
      if (!settled.recorded) {
        await audit(actor.id, 'order_edit.committed', 'OrderEdit', id, { orderId: order.updated.id, newSubtotal: order.updated.subtotal, newTotal: order.updated.grandTotal, refundPending: true })
        return json({ order: order.updated, paymentAdjustment: order.paymentAdjustment, refundPending: true, message: 'The order edit is saved. Its refund is pending until the gateway confirms it.' }, { status: 202 })
      }
    }

    await audit(actor.id, 'order_edit.committed', 'OrderEdit', id, { orderId: order.updated.id, newSubtotal: order.updated.subtotal, newTotal: order.updated.grandTotal })
    return json({ order: order.updated, paymentAdjustment: order.paymentAdjustment })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unable to commit order edit'
    if (message === ORDER_EDIT_ORDER_CONFLICT_MESSAGE || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034')) {
      return json({ error: ORDER_EDIT_ORDER_CONFLICT_MESSAGE }, { status: 409 })
    }
    return routeError(e, 'Unable to commit order edit', 400)
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('orderEdits.manage')
    const { id } = await params
    const discarded = await db.$transaction(async tx => {
      const edit = await tx.orderEdit.findUnique({ where: { id } })
      if (!edit) throw userError('Order edit not found', 404)
      if (edit.status !== 'OPEN') throw userError('Order edit is no longer open', 409)
      return tx.orderEdit.update({ where: { id }, data: { status: 'DISCARDED' } })
    })
    await audit(actor.id, 'order_edit.discarded', 'OrderEdit', id, { orderId: discarded.orderId })
    return json({ ok: true })
  } catch (e) {
    return routeError(e, 'Unable to discard order edit', 400)
  }
}
