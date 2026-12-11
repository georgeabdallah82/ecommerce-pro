import { db } from '@/lib/prisma'
import { fulfillOrderStock, reserveStock, undoReservations } from '@/lib/inventory'
import { nextOrderNumber } from '@/lib/order-number'
import { getStoreCurrency } from '@/lib/store-currency'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'
import { isUniqueConflict } from '@/lib/error-classify'

// The shop's till (docs/till-2026-12.md). A sale rung up at the counter becomes an ordinary order, so stock, reports,
// returns and the customer's history all see it, marked channel "pos": paid, handed over and done on the spot.
// Prices always come from the products here, never from the till's screen; the till only says what and how many.

export { POS_CHANNEL, TENDER_METHODS, TENDER_LABEL, MAX_LINES, MAX_QUANTITY, discountAmount, settleTenders, primaryMethod, validClientRef } from '@/lib/pos-math'
export type { TenderMethod, Tender, SaleLineInput, DiscountInput } from '@/lib/pos-math'
import { POS_CHANNEL, TENDER_LABEL, MAX_LINES, MAX_QUANTITY, discountAmount, settleTenders, primaryMethod, validClientRef, type DiscountInput, type SaleLineInput } from '@/lib/pos-math'

type Cashier = { id: string; name?: string | null; email: string }
export type SaleInput = { clientRef: unknown; lines: unknown; discount?: DiscountInput; tenders: unknown; customer?: { name?: unknown; phone?: unknown; email?: unknown }; note?: unknown }

export async function createPosSale(cashier: Cashier, input: SaleInput, opts: { canDiscount: boolean }) {
  const clientRef = validClientRef(input.clientRef)
  if (!clientRef) throw userError('This sale has no reference. Start the sale again.')
  // Already recorded (a retry after a dropped connection, or a double tap): the same order, not a second one.
  const existing = await db.order.findUnique({ where: { clientRef } })
  if (existing) return { order: existing, replay: true }

  const rawLines = Array.isArray(input.lines) ? input.lines as SaleLineInput[] : []
  if (!rawLines.length) throw userError('The cart is empty.')
  if (rawLines.length > MAX_LINES) throw userError(`A sale can have at most ${MAX_LINES} lines.`)
  const merged = new Map<string, { productId: string; variantId: string | null; quantity: number }>()
  for (const line of rawLines) {
    const productId = String(line?.productId || '')
    const variantId = line?.variantId ? String(line.variantId) : null
    const quantity = Math.floor(Number(line?.quantity))
    if (!productId) throw userError('A line in the cart has no product.')
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw userError(`Quantity must be between 1 and ${MAX_QUANTITY}.`)
    const key = `${productId}:${variantId ?? ''}`
    const next = (merged.get(key)?.quantity ?? 0) + quantity
    if (next > MAX_QUANTITY) throw userError(`Quantity must be between 1 and ${MAX_QUANTITY}.`)
    merged.set(key, { productId, variantId, quantity: next })
  }

  const productIds = [...new Set([...merged.values()].map(l => l.productId))]
  const products = await db.product.findMany({ where: { id: { in: productIds }, status: 'ACTIVE' }, include: { variants: true, inventory: true } })
  const byId = new Map(products.map(p => [p.id, p]))
  let subtotal = 0
  const items: { productId: string; variantId: string | null; name: string; sku: string; quantity: number; unitPrice: number; totalPrice: number }[] = []
  for (const line of merged.values()) {
    const product = byId.get(line.productId)
    if (!product) throw userError('A product in the cart is no longer for sale. Remove it and try again.')
    if (product.giftCard) throw userError(`${product.name} is a gift card: sell gift cards from the admin.`)
    const variant = line.variantId ? product.variants.find(v => v.id === line.variantId) : undefined
    if (line.variantId && !variant) throw userError(`That option of ${product.name} no longer exists.`)
    if (!line.variantId && product.variants.length > 0) throw userError(`Choose an option for ${product.name}.`)
    const unitPrice = variant?.price ?? product.basePrice
    subtotal += unitPrice * line.quantity
    items.push({ productId: product.id, variantId: variant?.id ?? null, name: product.name + (variant ? ` — ${variant.name}` : ''), sku: variant?.sku ?? product.sku, quantity: line.quantity, unitPrice, totalPrice: unitPrice * line.quantity })
  }

  const wantsDiscount = !!input.discount && Number(input.discount.value) > 0
  if (wantsDiscount && !opts.canDiscount) throw userError('You cannot give discounts at the till. Ask a manager.', 403)
  const discount = wantsDiscount ? discountAmount(subtotal, { type: input.discount!.type === 'percent' ? 'percent' : 'amount', value: Number(input.discount!.value) }) : 0
  const grandTotal = subtotal - discount
  const { tenders, cashReceived, change } = settleTenders(grandTotal, input.tenders)

  const name = String(input.customer?.name ?? '').trim().slice(0, 120)
  const phone = String(input.customer?.phone ?? '').trim().slice(0, 80) || null
  const email = String(input.customer?.email ?? '').trim().toLowerCase().slice(0, 320)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('That email address does not look right. Leave it empty if the customer has none.')
  const customer = email ? await db.user.findUnique({ where: { email }, select: { id: true } }) : null
  const note = String(input.note ?? '').trim().slice(0, 1000) || null

  const currency = await getStoreCurrency()
  const orderNumber = await nextOrderNumber()
  const cashierName = cashier.name?.trim() || cashier.email
  const paid = tenders.map(t => `${TENDER_LABEL[t.method]} ${(t.amount / 100).toFixed(2)}`).join(', ')
  const address = { firstName: name || 'Walk-in customer', lastName: '', line1: 'Sold in the shop', line2: '', city: '', region: '', postalCode: '', country: '', phone: phone ?? '' }

  let order: Awaited<ReturnType<typeof db.order.create>>
  try {
    order = await db.$transaction(async (tx: any) => {
      // The database client runs these steps one by one rather than all-or-nothing (lib/prisma.ts): if any step
      // fails, hand back the stock this sale already took before giving up.
      const taken: { inventoryId: string; quantity: number }[] = []
      try {
        for (const item of items) taken.push(...await reserveStock(tx, byId.get(item.productId)!, item.variantId, item.quantity, orderNumber))
        const created = await tx.order.create({ data: {
          orderNumber, userId: customer?.id ?? null, email, phone,
          subtotal, discountTotal: discount, shippingTotal: 0, taxTotal: 0, grandTotal, currency,
          status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: primaryMethod(tenders),
          shippingAddressJson: JSON.stringify(address), billingAddressJson: null, shippingMethod: 'In the shop', notes: note,
          channel: POS_CHANNEL, cashierId: cashier.id, clientRef,
          tendersJson: JSON.stringify({ tenders, cashReceived, change }),
          items: { create: items },
          events: { create: [{ status: 'DELIVERED', message: `Sold in the shop by ${cashierName}. Paid: ${paid}${change > 0 ? `; change ${(change / 100).toFixed(2)}` : ''}.` }] },
          paymentTransactions: { create: tenders.map(t => ({ provider: 'pos', externalId: null, status: 'paid', amount: t.amount, currency })) },
        } })
        return created
      } catch (error) {
        await undoReservations(tx, taken, orderNumber, 'Till sale not completed').catch(() => undefined)
        throw error
      }
    }, { requireTransaction: true } as any)
    // The goods leave with the customer: what was held for the sale comes off the shelf. The sale is paid and recorded
    // either way; if this step fails the stock stays held for the order and the order says so, for staff to adjust.
    try {
      const orderId = order.id
      await db.$transaction(async (tx: any) => { await fulfillOrderStock(tx, orderId) }, { requireTransaction: true } as any)
    } catch (error) {
      console.error('[pos] stock for a till sale was not taken off the shelf', order.orderNumber, error)
      await db.orderEvent.create({ data: { orderId: order.id, status: 'DELIVERED', message: 'Stock for this sale is still held, not taken off the shelf. Adjust it in Inventory.' } }).catch(() => undefined)
    }
  } catch (error) {
    // Two tries of the same sale at the same moment: the first one recorded it.
    if (isUniqueConflict(error)) {
      const again = await db.order.findUnique({ where: { clientRef } })
      if (again) return { order: again, replay: true }
    }
    throw error
  }

  runInBackground(dispatchWebhookEvent('order.created', { id: order.id, orderNumber: order.orderNumber, email: order.email, grandTotal: order.grandTotal, currency: order.currency, status: order.status, paymentStatus: order.paymentStatus }).catch(e => console.error('[webhook] order.created dispatch failed', e)))
  return { order, replay: false }
}
