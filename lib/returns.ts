import { db } from '@/lib/prisma'
import { getShopLocationId, rowsForChannel, type StockChannel } from '@/lib/shop-stock'
import { getPaymentProvider } from '@/lib/payments'
import { audit } from '@/lib/audit'
import { sendReturnStatusEmail } from '@/lib/email'
import { redeemedGiftCard, restoreGiftCardBalance } from '@/lib/gift-cards'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'

// Extended (Accelerate) client payload inference doesn't always widen nested `include`
// relations correctly, so query results are asserted to the shape actually queried.
export type ReturnOrderItem = { id: string; name: string; productId: string; variantId: string | null; quantity: number }
export type ReturnOrderPaymentTransaction = { id: string; status: string; amount: number; provider: string; externalId: string | null; createdAt: Date; rawJson: string | null }
export type ReturnableOrder = {
  id: string; orderNumber: string; userId: string | null; status: string; paymentStatus: string
  grandTotal: number; currency: string; updatedAt: Date; paymentMethod: string
  items: ReturnOrderItem[]; paymentTransactions: ReturnOrderPaymentTransaction[]
}

// Sums quantities already claimed by any non-terminal return request (REQUESTED counts too,
// so a second request can't over-claim the same item while the first is still pending) plus
// quantities already physically restocked via a RETURN inventory movement.
export async function alreadyReturnedQuantities(tx: any, orderId: string, orderNumber: string): Promise<Map<string, number>> {
  const previousReturns = (await tx.returnRequest.findMany({ where: { orderId, status: { notIn: ['REJECTED', 'CANCELLED'] } }, include: { items: true } })) as unknown as { items: { orderItemId: string; quantity: number }[] }[]
  const byReturns = new Map<string, number>()
  for (const previous of previousReturns) for (const item of previous.items) byReturns.set(item.orderItemId, (byReturns.get(item.orderItemId) || 0) + Math.max(0, item.quantity))
  // Units put back on the shelf by "Customer return" movements: also a return made before return records existed.
  const byRestock = new Map<string, number>()
  const movementRows = await tx.inventoryMovement.findMany({ where: { referenceId: orderNumber, type: 'RETURN' } })
  for (const movement of movementRows) {
    const match = movement.reason?.match(/^Customer return ([^:]+):/)
    if (match) byRestock.set(match[1], (byRestock.get(match[1]) || 0) + Math.max(0, movement.quantity))
  }
  // An admin return with restock writes BOTH a return record and its restock movement for the same units. Adding them
  // counted those units twice, so a second return of the rest of the line was refused as "exceeds the quantity
  // purchased". Each unit is counted once: the larger of the two for each line.
  const alreadyReturned = new Map<string, number>()
  for (const id of new Set([...byReturns.keys(), ...byRestock.keys()])) alreadyReturned.set(id, Math.max(byReturns.get(id) || 0, byRestock.get(id) || 0))
  return alreadyReturned
}

// Validates a raw {orderItemId, quantity} list against what the order actually contains and
// what's already spoken for, deduping repeated lines for the same item.
export function normalizeReturnItems(order: ReturnableOrder, inputItems: unknown[], alreadyReturned: Map<string, number>) {
  const orderItemById = new Map(order.items.map(item => [item.id, item]))
  const requestedQuantities = new Map<string, number>()
  for (const raw of inputItems as any[]) {
    const orderItemId = String(raw?.orderItemId || '').trim()
    const quantity = Number(raw?.quantity)
    const item = orderItemById.get(orderItemId)
    if (!item) throw userError(`Order item ${orderItemId} was not found`)
    if (!Number.isInteger(quantity) || quantity <= 0) throw userError(`Invalid return quantity for ${item.name}`)
    const totalRequested = (requestedQuantities.get(orderItemId) || 0) + quantity
    if (totalRequested + (alreadyReturned.get(orderItemId) || 0) > item.quantity) throw userError(`Return quantity for ${item.name} exceeds the quantity purchased`)
    requestedQuantities.set(orderItemId, totalRequested)
  }
  const normalized: Array<{ orderItemId: string; quantity: number; item: ReturnOrderItem }> = []
  for (const [orderItemId, quantity] of requestedQuantities) normalized.push({ orderItemId, quantity, item: orderItemById.get(orderItemId)! })
  if (!normalized.length) throw userError('At least one return item is required')
  return normalized
}

export function remainingRefundable(order: ReturnableOrder) {
  const refunded = order.paymentTransactions.filter(t => ['refunded', 'partially_refunded'].includes(t.status)).reduce((sum, t) => sum + t.amount, 0)
  return Math.max(0, order.grandTotal - refunded)
}

// Shared by every route that can issue a new refund on top of an order's existing
// paymentTransactions (returns create/receive, order-edit commit) -- mirrors the guard
// app/api/admin/refunds/route.ts already has. A transaction sitting at 'refund_pending'
// hasn't settled yet, so the order's paymentStatus hasn't moved to reflect it and
// remainingRefundable() still counts it as available. Without this, a second refund issued
// here while the first is still settling can push the combined refunded total past
// grandTotal once both complete.
export function hasPendingRefund(order: ReturnableOrder) {
  return order.paymentTransactions.some(t => t.status === 'refund_pending')
}

// channel: where the items go back. A POS sale's items go back to the shop, every other order's to the website's stock
// (lib/shop-stock.ts); with no shop location set, both are the same rows.
export async function restockReturnEntries(tx: any, entries: Array<{ orderItemId: string; quantity: number; item: ReturnOrderItem }>, orderNumber: string, reasonText: string, channel: StockChannel = 'online') {
  const restockedInventoryIds = new Set<string>()
  const shopLocationId = await getShopLocationId(tx)
  for (const entry of entries) {
    const dedicated = await tx.inventoryItem.findMany({ where: { productId: entry.item.productId, variantId: entry.item.variantId || null }, orderBy: { id: 'asc' } })
    const shared = entry.item.variantId ? await tx.inventoryItem.findMany({ where: { productId: entry.item.productId, variantId: null }, orderBy: { id: 'asc' } }) : []
    const all = dedicated.length ? dedicated : shared
    if (!all.length) throw new Error(`No inventory row exists for ${entry.item.name}`)
    let rows: any[] = rowsForChannel(all as any[], channel, shopLocationId)
    // The channel has no row for it yet (all its stock sits on the other side): make one.
    if (!rows.length) rows = [await tx.inventoryItem.create({ data: { productId: entry.item.productId, variantId: dedicated.length ? (entry.item.variantId || null) : null, locationId: channel === 'shop' ? shopLocationId : null, quantity: 0, reserved: 0 } })]
    let remaining = entry.quantity
    for (const row of rows) {
      if (remaining <= 0) break
      const add = remaining
      await tx.inventoryItem.update({ where: { id: row.id }, data: { quantity: { increment: add } } })
      restockedInventoryIds.add(row.id)
      await tx.inventoryMovement.create({ data: { inventoryId: row.id, type: 'RETURN', quantity: add, reason: `Customer return ${entry.orderItemId}: ${reasonText.slice(0, 1000)}`, referenceId: orderNumber } })
      remaining -= add
    }
    if (remaining > 0) throw new Error(`Unable to restock ${entry.item.name}`)
  }
  return restockedInventoryIds
}

// An order edit that changes the grand total on an order that's already been paid needs the
// same "money just moved out of sync" handling a return's refund gets. This classifies which
// direction it goes in (and how much) so the caller -- app/api/admin/order-edits/[id]/route.ts
// -- knows whether to create a refund or a pending-charge PaymentTransaction. A decrease can be
// refunded through the gateway; an increase has no re-charge mechanism, so it's surfaced as a
// charge the customer owes rather than acted on automatically.
export function classifyOrderEditPaymentAdjustment(paymentStatus: string, grandDelta: number): { type: 'refund' | 'charge'; amount: number } | null {
  if (grandDelta === 0 || !['PAID', 'PARTIALLY_REFUNDED'].includes(paymentStatus)) return null
  return grandDelta < 0 ? { type: 'refund', amount: -grandDelta } : { type: 'charge', amount: grandDelta }
}

// An order edit changes item quantities/prices, so the tax owed must be recalculated against
// the new subtotal -- otherwise an item added by the edit is silently untaxed (or a removed
// item keeps being taxed). Discount and shipping are left as originally granted (an edit
// doesn't renegotiate a coupon or shipping tier), but the discount is still prorated across
// taxable/non-taxable items by their share of the new subtotal, so tax isn't charged on a
// share of the order the discount already covered -- same reasoning as
// taxableAmountAfterRewards in lib/discounts.ts. grandTotal is then derived from these parts
// (rather than carried forward as `current.grandTotal + delta`) so the invoice/email breakdown
// -- subtotal, discount, shipping, tax -- always sums to the displayed total.
export function recomputeOrderEditTotals(params: { nextSubtotal: number; nextTaxableSubtotal: number; discountTotal: number; shippingTotal: number; taxRatePercent: number }): { taxTotal: number; grandTotal: number } {
  const { nextSubtotal, nextTaxableSubtotal, discountTotal, shippingTotal, taxRatePercent } = params
  const discountTaxableShare = nextSubtotal > 0 ? Math.round(discountTotal * nextTaxableSubtotal / nextSubtotal) : 0
  const taxableAfterDiscount = Math.max(0, nextTaxableSubtotal - discountTaxableShare)
  const taxTotal = Math.round(taxableAfterDiscount * taxRatePercent / 100)
  const grandTotal = Math.max(0, nextSubtotal - discountTotal + shippingTotal + taxTotal)
  return { taxTotal, grandTotal }
}

// Picks the most recent non-manual captured/authorized/paid transaction to refund against,
// mirroring how the original direct-return flow chose a refund target. A wallet-paid order's
// only PaymentTransaction row is the 'checkout' bookkeeping row checkout itself creates (see
// app/api/checkout/route.ts) -- that's never a real gateway, so it must never be picked here;
// wallet orders are refunded by crediting the customer's wallet instead, exactly like the
// standalone refund endpoint (app/api/admin/refunds/route.ts) already does.
export function pickRefundSource(order: ReturnableOrder) {
  if (order.paymentMethod === 'WALLET') return { refundProvider: 'wallet' as const, refundExternalId: null as string | null }
  const original = order.paymentTransactions.filter(t => t.provider !== 'manual' && ['paid', 'captured', 'authorized'].includes(t.status) && t.externalId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  return { refundProvider: original?.provider || 'manual', refundExternalId: original?.externalId || null }
}

// v is `undefined` whenever the field simply isn't a safe integer -- mirrors the identical
// helper duplicated in checkout/route.ts and the areeba webhook, which read a payment
// transaction's rawJson for a different purpose (checkout-time bookkeeping) and are left
// alone; this copy is the one shared by every path that can *refund* an order.
function parseCoinsUsed(rawJson: string | null) {
  if (!rawJson) return 0
  try {
    const parsed = JSON.parse(rawJson) as { coinsUsed?: unknown }
    return Number.isSafeInteger(parsed.coinsUsed) ? Math.max(0, Number(parsed.coinsUsed)) : 0
  } catch { return 0 }
}

// Restores coins spent on an order proportionally to how much of the order has now been
// refunded -- the same math the standalone refund endpoint (app/api/admin/refunds/route.ts)
// already used, now shared so every refund path (direct refund, return, order-edit) agrees on
// how many coins a customer gets back instead of only the standalone endpoint restoring them
// while a return or order-edit refund silently lost the customer's coins. Order cancellation
// is deliberately not routed through this: it already fully reverses coins via its own
// type:'REVERSAL' entry (app/api/admin/orders/route.ts), a different business event (voiding
// the whole order) from a partial refund.
// Idempotent: sums what's already been restored for this order and only tops up the delta, so
// calling it again after a second partial refund doesn't double-credit the first portion.
export async function restoreCoinsForRefund(tx: any, params: { order: { id: string; userId: string | null; grandTotal: number; paymentTransactions: Array<{ provider: string; rawJson: string | null }> }; successfulRefunds: number; refundId: string }) {
  const { order, successfulRefunds, refundId } = params
  const checkoutTx = order.paymentTransactions.find(t => t.provider === 'checkout' && t.rawJson)
  const coinsUsed = parseCoinsUsed(checkoutTx?.rawJson || null)
  if (!order.userId || coinsUsed <= 0 || order.grandTotal <= 0) return
  const prefix = `coin-refund:${order.id}:`
  const restoredAggregate = await tx.coinTransaction.aggregate({ where: { userId: order.userId, type: 'REFUND', referenceId: { startsWith: prefix } }, _sum: { amount: true } })
  const restored = Math.max(0, Number(restoredAggregate._sum.amount || 0))
  const target = Math.min(coinsUsed, Math.floor(coinsUsed * successfulRefunds / order.grandTotal))
  const delta = target - restored
  if (delta > 0) {
    await tx.coinTransaction.create({ data: { id: `coin_refund_${refundId}`, userId: order.userId, amount: delta, type: 'REFUND', reason: 'Order refund coin restoration', referenceId: `${prefix}${refundId}` } })
  }
}

// Credits a refund back to the customer's wallet, mirroring the WalletTransaction the
// standalone refund endpoint creates. Idempotent on refundId (a referenceId collision is a
// no-op) so it's safe to call unconditionally wherever a wallet refund is settled.
export async function creditWalletRefund(tx: any, params: { userId: string | null; refundId: string; amount: number; currency: string }) {
  const { userId, refundId, amount, currency } = params
  if (!userId || amount <= 0) return
  const referenceId = `wallet-refund:${refundId}`
  const duplicate = await tx.walletTransaction.findFirst({ where: { userId, referenceId, type: 'REFUND' }, select: { id: true } })
  if (duplicate) return
  await tx.walletTransaction.create({ data: { id: `wal_refund_${refundId}`, userId, amount, currency, type: 'REFUND', reason: 'Order refund credited to wallet', referenceId } })
}

// Post-commit gateway refund step, shared by every path that can issue a refund tied to an
// order (return receipt, order-edit price reduction, order cancellation). Never throws -- on
// gateway failure it marks the refund transaction failed and returns ok: false so the caller
// can report a 502 without rolling back whatever was already committed. `returnId` is
// optional: when a return isn't involved (e.g. an order-edit refund), that update is simply
// skipped. `keepOrderStatus` is for a caller (order cancellation) that already moved the order
// to its own terminal status before calling this -- without it, a fully-settled refund here
// would force status back to 'REFUNDED', clobbering an order the caller just set to CANCELLED.
export async function settleReturnRefund(actorId: string, params: { returnId?: string; orderId: string; refundId: string; refundProvider: string; refundExternalId: string | null; amount: number; currency: string; auditAction?: string; keepOrderStatus?: boolean }) {
  const { returnId, orderId, refundId, refundProvider, refundExternalId, amount, currency, keepOrderStatus } = params
  const auditAction = params.auditAction || 'order.return_refund'
  // `completed` tells the caller whether this call already sent the return-status email for a
  // REFUNDED transition (the synchronous "refunded" branch below), so it knows not to send its
  // own follow-up email for a transition that already happened -- only the "pending" branch
  // leaves the return's status (and thus the email for it) up to the caller. A wallet refund is
  // also settled synchronously (the wallet credit, not a gateway call) by the caller, so it's
  // skipped here exactly like manual.
  if (refundProvider === 'manual' || refundProvider === 'wallet') return { ok: true as const, completed: false as const, recorded: true as const }
  // The gateway is asked first, outside any transaction. A gateway that refuses marks the refund failed.
  let gatewayResult: 'refunded' | 'pending' | null = null
  try {
    if (!refundExternalId) throw userError('Paid gateway transaction is missing its external reference')
    const provider = await getPaymentProvider(refundProvider)
    if (provider.name !== refundProvider || !provider.refundPayment) throw new Error(`Payment provider ${refundProvider} is not available for refunds`)
    gatewayResult = await provider.refundPayment(refundExternalId, amount, currency)
  } catch (error) {
    await db.paymentTransaction.update({ where: { id: refundId }, data: { status: 'refund_failed', rawJson: JSON.stringify({ returnId, error: error instanceof Error ? error.message : 'Gateway refund failed' }).slice(0, 5000) } })
    await audit(actorId, `${auditAction}_failed`, 'Order', orderId, { returnId, refundId, provider: refundProvider })
    return { ok: false as const, completed: false as const, recorded: false as const }
  }
  if (gatewayResult !== 'refunded') {
    await audit(actorId, `${auditAction}_pending`, 'Order', orderId, { returnId, refundId, amount, provider: refundProvider })
    return { ok: true as const, completed: false as const, recorded: false as const }
  }

  // The gateway has refunded the money, so from here the refund is never marked failed. If the store cannot record
  // it in one transaction, it stays pending on the order until the gateway confirms it.
  try {
    await db.$transaction(async tx => {
      // Locks the order row, so two refunds on one order record their coin and gift-card restores one after the other.
      await tx.order.update({ where: { id: orderId }, data: { updatedAt: new Date() } })
      await tx.paymentTransaction.update({ where: { id: refundId }, data: { status: 'refunded' } })
      if (returnId) await tx.returnRequest.update({ where: { id: returnId }, data: { status: 'REFUNDED', refundedAt: new Date() } })
      const orderRow = await tx.order.findUnique({ where: { id: orderId }, include: { paymentTransactions: true } })
      if (!orderRow) throw userError('Order not found')
      const successfulRefunds = orderRow.paymentTransactions.filter(t => ['refunded', 'partially_refunded'].includes(t.status)).reduce((sum, t) => sum + t.amount, 0)
      const paymentStatus = successfulRefunds >= orderRow.grandTotal ? 'REFUNDED' : 'PARTIALLY_REFUNDED'
      await tx.order.update({ where: { id: orderRow.id }, data: { paymentStatus, status: keepOrderStatus ? orderRow.status : (paymentStatus === 'REFUNDED' ? 'REFUNDED' : orderRow.status) } })
      await restoreCoinsForRefund(tx, { order: orderRow, successfulRefunds, refundId })
      const redeemedGift = redeemedGiftCard(orderRow.paymentTransactions)
      if (redeemedGift) await restoreGiftCardBalance(tx, orderRow.id, redeemedGift, successfulRefunds, orderRow.grandTotal)
      await tx.auditLog.create({ data: { actorId, action: `${auditAction}_completed`, entity: 'Order', entityId: orderRow.id, metadataJson: JSON.stringify({ returnId, refundId, amount, provider: refundProvider }) } })
    }, { requireTransaction: true } as any)
  } catch (error) {
    console.error(`[${auditAction}] gateway refund ${refundId} was accepted but not recorded; it stays pending`, error)
    await audit(actorId, `${auditAction}_recording_failed`, 'Order', orderId, { returnId, refundId, amount, provider: refundProvider }).catch(() => {})
    return { ok: true as const, completed: false as const, recorded: false as const }
  }
  if (returnId) runInBackground(sendReturnStatusEmail(returnId, orderId).catch(error => console.error('[email] return status email failed', error)))
  return { ok: true as const, completed: true as const, recorded: true as const }
}
