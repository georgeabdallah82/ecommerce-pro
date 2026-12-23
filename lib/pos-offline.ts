// Sales made while the shop's internet was down (docs/pos-offline-2026-12.md, till round 5).
//
// The till keeps a cash sale on the device when it cannot reach the server, gives the customer a receipt marked
// "pending", and sends the sale here when the connection is back. By then the customer has paid and gone, so this does
// not refuse a sale the way an online sale is refused (a price changed since, a unit sold elsewhere meanwhile, a rate
// changed): it records the sale as it happened, at the time it happened, and lists anything that did not match for a
// manager to check. What it does refuse are sales a till must never keep offline (anything but cash, a customer
// account, a code, a gift card, an exchange): those prove the request did not come from the till's offline queue.
import { db } from '@/lib/prisma'
import { nextOrderNumber } from '@/lib/order-number'
import { getStoreCurrency } from '@/lib/store-currency'
import { userError } from '@/lib/user-error'
import { isUniqueConflict } from '@/lib/error-classify'
import { audit } from '@/lib/audit'
import { runInBackground } from '@/lib/background'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { sellsWithoutStock, takeFreeUnits } from '@/lib/inventory'
import { getShopLocationId, sellingRows } from '@/lib/shop-stock'
import { currentRate, getLbpStep } from '@/lib/pos-fx'
import { alertOfflineSale } from '@/lib/order-alerts'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import { MAX_LINES, MAX_QUANTITY, POS_CHANNEL, primaryMethod, settleTenders, validClientRef } from '@/lib/pos-math'
import { validTerminalId } from '@/lib/pos'

type Cashier = { id: string; name?: string | null; email: string }

// How old a sale kept on a till may be when it arrives. Older than this is still recorded, and flagged.
export const OFFLINE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
// The only ways to pay offline: money the drawer holds. Everything else needs the server at the moment of the sale.
export const OFFLINE_METHODS = ['CASH', 'CASH_LBP'] as const

export type OfflineSaleInput = {
  clientRef: unknown; terminalId: unknown
  // When the sale was made on the till, and the register (shift) it was rung up on.
  offline: { madeAt: unknown; shiftId: unknown }
  // What the till charged: each line at the price it showed, and the discount it gave, in cents.
  lines: unknown; discount?: unknown; expectedTotal: unknown
  tenders: unknown; rate?: unknown; changeCurrency?: unknown; note?: unknown
  // Must all be empty: a till never keeps these offline.
  customer?: unknown; coupon?: unknown; giftCard?: unknown; exchange?: unknown
}

type Line = { productId: string; variantId: string | null; quantity: number; unitPrice: number }

function offlineLines(raw: unknown): Line[] {
  if (!Array.isArray(raw) || !raw.length) throw userError('This offline sale has no items.', 400, 'OFFLINE_REFUSED')
  if (raw.length > MAX_LINES) throw userError(`An offline sale has at most ${MAX_LINES} lines.`, 400, 'OFFLINE_REFUSED')
  return raw.map((l: any) => {
    const quantity = Math.round(Number(l?.quantity)), unitPrice = Math.round(Number(l?.unitPrice))
    if (typeof l?.productId !== 'string' || !l.productId) throw userError('An item in this offline sale is not a product.', 400, 'OFFLINE_REFUSED')
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw userError('An item in this offline sale has a wrong quantity.', 400, 'OFFLINE_REFUSED')
    if (!Number.isInteger(unitPrice) || unitPrice < 0) throw userError('An item in this offline sale has a wrong price.', 400, 'OFFLINE_REFUSED')
    return { productId: l.productId, variantId: typeof l.variantId === 'string' && l.variantId ? l.variantId : null, quantity, unitPrice }
  })
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'object' && Object.values(v as object).every(x => x === undefined || x === null || x === ''))

export async function recordOfflineSale(cashier: Cashier, input: OfflineSaleInput, opts: { discountLimit: number | null }) {
  const clientRef = validClientRef(input.clientRef)
  if (!clientRef) throw userError('This offline sale has no reference.', 400, 'OFFLINE_REFUSED')
  const terminalId = validTerminalId(input.terminalId)
  if (!terminalId) throw userError('This offline sale has no POS name.', 400, 'OFFLINE_REFUSED')
  // Sent before, and the answer lost: the same sale, never a second one.
  const existing = await db.order.findUnique({ where: { clientRef } })
  if (existing) {
    if (existing.cashierId !== cashier.id || existing.terminalId !== terminalId) throw userError('This sale reference belongs to another POS or cashier.', 409, 'REF_TAKEN')
    return { order: existing, replay: true as const, flags: [] as string[] }
  }
  if (!isEmpty(input.customer) || !isEmpty(input.coupon) || !isEmpty(input.giftCard) || !isEmpty(input.exchange))
    throw userError('A sale with a customer account, a code, a gift card or an exchange cannot be made offline.', 400, 'OFFLINE_REFUSED')

  const now = Date.now()
  const madeAtMs = Date.parse(String(input.offline?.madeAt ?? ''))
  if (!Number.isFinite(madeAtMs)) throw userError('This offline sale has no time.', 400, 'OFFLINE_REFUSED')
  const flags: string[] = []
  // A till's clock a little ahead counts as now; a sale "from the future" is recorded now and flagged.
  const madeAt = new Date(Math.min(madeAtMs, now))
  if (madeAtMs > now + 5 * 60_000) flags.push(`The till's clock was ahead: the sale said ${new Date(madeAtMs).toISOString()}.`)
  if (now - madeAtMs > OFFLINE_MAX_AGE_MS) flags.push('It reached the server more than 7 days after it was made.')

  // The register it was rung up on: this cashier's, on this till.
  const shiftId = typeof input.offline?.shiftId === 'string' ? input.offline.shiftId : ''
  const shift = shiftId ? await db.posShift.findUnique({ where: { id: shiftId } }) : null
  if (!shift || shift.cashierId !== cashier.id || shift.terminalId !== terminalId) throw userError('This offline sale is not from your register on this POS.', 403, 'OFFLINE_REFUSED')
  if (shift.status === 'CLOSED') flags.push('It arrived after its register was closed, so the drawer count at closing did not include it.')

  const lines = offlineLines(input.lines)
  const products = await db.product.findMany({ where: { id: { in: [...new Set(lines.map(l => l.productId))] } }, include: { variants: true } })
  const byId = new Map(products.map((p: any) => [p.id, p]))
  for (const line of lines) {
    const product = byId.get(line.productId)
    if (!product) throw userError('An item in this offline sale no longer exists. A manager records it by hand.', 409, 'OFFLINE_REFUSED')
    if (product.giftCard) throw userError('A gift card cannot be sold offline.', 400, 'OFFLINE_REFUSED')
    const variant = line.variantId ? product.variants.find((v: any) => v.id === line.variantId) : null
    if (line.variantId && !variant) throw userError(`An option of ${product.name} in this offline sale no longer exists. A manager records it by hand.`, 409, 'OFFLINE_REFUSED')
    const listPrice = variant?.price ?? product.basePrice
    if (line.unitPrice !== listPrice) flags.push(`${product.name}${variant ? ` — ${variant.name}` : ''} was charged ${(line.unitPrice / 100).toFixed(2)}; its price is now ${(listPrice / 100).toFixed(2)}.`)
  }
  const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0)
  const discount = Math.max(0, Math.round(Number(input.discount ?? 0)) || 0)
  if (discount > subtotal) throw userError('The discount on this offline sale is more than the sale.', 400, 'OFFLINE_REFUSED')
  if (discount > 0 && opts.discountLimit !== null && subtotal > 0 && discount * 100 > subtotal * opts.discountLimit)
    flags.push(`A discount of ${(discount / 100).toFixed(2)} is above the ${opts.discountLimit}% a cashier may give without a manager.`)
  const total = subtotal - discount
  if (Math.round(Number(input.expectedTotal)) !== total) throw userError('The total of this offline sale does not add up.', 400, 'OFFLINE_REFUSED')
  if (total <= 0) throw userError('An offline sale must be paid for.', 400, 'OFFLINE_REFUSED')

  // Cash only. Pounds at the rate the till showed: that is what the customer was charged.
  const tenders = Array.isArray(input.tenders) ? input.tenders : []
  if (!tenders.length || tenders.some((t: any) => !OFFLINE_METHODS.includes(t?.method))) throw userError('Only cash is taken offline.', 400, 'OFFLINE_REFUSED')
  const usesLbp = tenders.some((t: any) => t?.method === 'CASH_LBP') || input.changeCurrency === 'LBP'
  const tillRate = Math.round(Number(input.rate))
  const [rateNow, lbpStep] = await Promise.all([currentRate(), getLbpStep()])
  if (usesLbp && !(tillRate > 0)) throw userError('Pounds were taken offline without a rate.', 400, 'OFFLINE_REFUSED')
  if (usesLbp && tillRate !== rateNow?.lbpPerUsd) flags.push(`Pounds were taken at ${tillRate.toLocaleString('en-US')} LBP per dollar; the rate is now ${rateNow ? rateNow.lbpPerUsd.toLocaleString('en-US') : 'not set'}.`)
  const settlement = settleTenders(total, tenders, { rate: usesLbp ? tillRate : null, lbpStep, changeCurrency: input.changeCurrency === 'LBP' ? 'LBP' : 'USD' })

  const currency = await getStoreCurrency()
  const orderNumber = await nextOrderNumber()
  const note = String(input.note ?? '').trim().slice(0, 1000) || null
  const cashierName = cashier.name?.trim() || cashier.email
  const paid = settlement.tenders.map(t => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${(t.lbp ?? 0).toLocaleString('en-US')} (${(t.amount / 100).toFixed(2)})` : `${MONEY_LABEL[t.method] ?? t.method} ${(t.amount / 100).toFixed(2)}`)
  const changeText = settlement.change > 0 ? `; change ${settlement.changeCurrency === 'LBP' ? `${settlement.changeLbp.toLocaleString('en-US')} LBP` : (settlement.change / 100).toFixed(2)}` : ''
  const address = { firstName: 'Walk-in customer', lastName: '', line1: 'Sold in the shop', line2: '', city: '', region: '', postalCode: '', country: '', phone: '' }

  let order: any
  try {
    order = await db.$transaction(async (tx: any) => {
      // The shelf, read now: take what the shop still has. Units sold offline that the shelf no longer holds (sold
      // online or at another till meanwhile) are not taken twice; the shortfall is listed for a manager to count.
      const shopLocationId = await getShopLocationId(tx)
      const current = new Map<string, any>((await tx.product.findMany({ where: { id: { in: [...byId.keys()] } }, include: { inventory: true } })).map((p: any) => [p.id, p]))
      const taken: Array<{ inventoryId: string; quantity: number }> = []
      for (const line of lines) {
        const product = current.get(line.productId)
        if (sellsWithoutStock(product)) continue
        let remaining = line.quantity
        const rows = [...sellingRows(product.inventory as any[], line.variantId, 'shop', shopLocationId)].sort((a: any, b: any) => (b.quantity - b.reserved) - (a.quantity - a.reserved))
        for (const row of rows) {
          if (remaining <= 0) break
          const fresh = await tx.inventoryItem.findUnique({ where: { id: row.id } })
          const n = Math.min(remaining, Math.max(0, fresh.quantity - fresh.reserved))
          if (n > 0 && await takeFreeUnits(tx, row.id, n, 'quantity')) { taken.push({ inventoryId: row.id, quantity: n }); remaining -= n }
        }
        if (remaining > 0) flags.push(`${product.name}: ${remaining} sold that the shop's stock no longer had. Count the shelf.`)
      }
      const created = await tx.order.create({ data: {
        orderNumber, userId: null, email: '', phone: null, couponCode: null,
        subtotal, discountTotal: discount, shippingTotal: 0, taxTotal: 0, grandTotal: total, currency,
        status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: primaryMethod(settlement.tenders),
        shippingAddressJson: JSON.stringify(address), billingAddressJson: null, shippingMethod: 'In the shop', notes: note,
        channel: POS_CHANNEL, cashierId: cashier.id, terminalId, clientRef, posShiftId: shift.id, lbpRate: usesLbp ? tillRate : (rateNow?.lbpPerUsd ?? null),
        // Dated when it was sold, so the day's and the shift's reports put it where it happened.
        createdAt: madeAt,
        tendersJson: JSON.stringify({ tenders: settlement.tenders, cashReceived: settlement.cashReceived, change: settlement.change, changeCurrency: settlement.changeCurrency, changeLbp: settlement.changeLbp, drawer: settlement.drawer, rate: settlement.rate, offline: { madeAt: madeAt.toISOString(), sentAt: new Date(now).toISOString(), flags } }),
        items: { create: lines.map(l => { const p = byId.get(l.productId); const v = l.variantId ? p.variants.find((x: any) => x.id === l.variantId) : null; return { productId: l.productId, variantId: l.variantId, name: p.name + (v ? ` — ${v.name}` : ''), sku: v?.sku ?? p.sku, quantity: l.quantity, unitPrice: l.unitPrice, totalPrice: l.unitPrice * l.quantity, unitCost: current.get(l.productId)?.costPrice ?? null } }) },
        events: { create: [{ status: 'DELIVERED', message: `Sold in the shop by ${cashierName} while the internet was down (${madeAt.toISOString()}), sent when it was back. Paid: ${paid}${changeText}.${flags.length ? ` To check: ${flags.join(' ')}` : ''}` }] },
        paymentTransactions: { create: settlement.tenders.map(t => ({ provider: 'pos', externalId: null, status: 'paid', amount: t.amount, currency })) },
      } })
      for (const t of taken) await tx.inventoryMovement.create({ data: { inventoryId: t.inventoryId, type: 'SALE_FULFILLMENT', quantity: t.quantity, reason: 'Sold offline at the POS', referenceId: orderNumber } })
      return created
    }, { requireTransaction: true } as any)
  } catch (error) {
    if (isUniqueConflict(error)) {
      const again = await db.order.findUnique({ where: { clientRef } })
      if (again && again.cashierId === cashier.id && again.terminalId === terminalId) return { order: again, replay: true as const, flags: [] as string[] }
    }
    throw error
  }

  await audit(cashier.id, 'pos.offline_sale', 'Order', order.id, { orderNumber, madeAt: madeAt.toISOString(), total, flags }).catch(error => console.error('[pos-offline] audit failed', error))
  if (flags.length) runInBackground(alertOfflineSale(order.id, orderNumber, flags).catch(error => console.error('[pos-offline] alert failed', error)))
  runInBackground(dispatchWebhookEvent('order.created', { id: order.id, orderNumber, email: '', grandTotal: total, currency, status: order.status, paymentStatus: order.paymentStatus }).catch(error => console.error('[webhook] order.created dispatch failed', error)))
  return { order, replay: false as const, flags }
}
