import { db } from '@/lib/prisma'
import { getShopLocationId } from '@/lib/shop-stock'
import { userError } from '@/lib/user-error'
import { audit } from '@/lib/audit'
import { getStoreIdentity } from '@/lib/store-identity'
import { orderPhoneMatches } from '@/lib/order-access'
import { internationalPhone } from '@/lib/phone'
import { alreadyReturnedQuantities, normalizeReturnItems, remainingRefundable, type ReturnableOrder } from '@/lib/returns'
import { POS_CHANNEL, validClientRef } from '@/lib/pos-math'
import { currentRate, getLbpStep } from '@/lib/pos-fx'
import { lockOpenShift, summarize } from '@/lib/pos-shift'
import { approverFor, type Approval } from '@/lib/pos-approval'
import { maskPhone } from '@/lib/pos-receipt'
import { creditAccount } from '@/lib/pos-accounts'
import { clawBackEarned, refundCoins } from '@/lib/pos-loyalty'
import { creditGiftCard, creditStoreCredit } from '@/lib/pos-balances'
import { MAX_RETURN_LINES, MONEY_LABEL, RETURN_CONDITIONS, lineNetValues, refundPart, unitsRefund, type RefundPart, type ReturnCondition } from '@/lib/pos-returns-shared'

// Returns and exchanges at the shop's till (docs/pos-returns-2026-12.md). Built on the store's returns (lib/returns.ts,
// the ReturnRequest table): a POS return is a ReturnRequest on a POS sale, recorded with the register shift, the
// cashier, the manager who approved it, and how the money went back. Never more than was bought comes back; the money
// is worked out here from what the customer paid; sellable items go back on the shelf (with a stock movement) and
// damaged ones are recorded but never restocked. Online orders are returned from Admin › Returns, as before.

type Actor = { id: string; name?: string | null; email: string; role: any; permissions?: any }
export const RETURN_APPROVAL_KEY = 'pos.returns.approvalCents'
export const DEFAULT_RETURN_APPROVAL = 2500
export function parseReturnApproval(raw: unknown): number {
  const n = Math.round(Number(raw))
  return raw === undefined || raw === null || raw === '' || !Number.isFinite(n) || n < 0 ? DEFAULT_RETURN_APPROVAL : Math.min(100_000_000, n)
}
export async function getReturnApproval() {
  const row = await db.setting.findUnique({ where: { key: RETURN_APPROVAL_KEY } }).catch(() => null)
  return parseReturnApproval(row?.value)
}

const SALE_INCLUDE = { items: true, paymentTransactions: true } as const
const cleanNumber = (raw: unknown) => { const n = String(raw ?? '').trim().replace(/^#/, ''); if (!/^[A-Za-z0-9-]{1,40}$/.test(n)) throw userError('Type the receipt number, e.g. 1042.'); return n }
const parseJson = (raw: string | null | undefined) => { try { return raw ? JSON.parse(raw) : null } catch { return null } }

// What a POS sale looks like to the returns screen: each line with what was bought, what came back already, and what
// it was really paid (after the sale's discount). The customer shows only as a masked phone.
async function saleView(order: any) {
  const already = await alreadyReturnedQuantities(db, order.id, order.orderNumber)
  const net = lineNetValues(order.items, order.subtotal, order.discountTotal)
  const returns = await db.returnRequest.findMany({ where: { orderId: order.id, status: { notIn: ['REJECTED', 'CANCELLED'] } }, orderBy: { createdAt: 'asc' }, include: { items: true } })
  const names = new Map(order.items.map((i: any) => [i.id, i.name]))
  return {
    id: order.id, number: order.orderNumber, createdAt: order.createdAt, total: order.grandTotal, currency: order.currency,
    paymentStatus: order.paymentStatus, refundable: remainingRefundable(order as ReturnableOrder),
    // Store credit can only go to a sale made for a customer account.
    hasAccount: Boolean(order.userId),
    phone: maskPhone(internationalPhone(order.phone) ? `+${internationalPhone(order.phone)}` : order.phone),
    paidBy: (parseJson(order.tendersJson)?.tenders ?? []).map((t: any) => ({ method: t.method, label: MONEY_LABEL[t.method] ?? t.method, amount: t.amount })),
    lines: order.items.map((i: any) => ({ orderItemId: i.id, name: i.name, sku: i.sku, quantity: i.quantity, unitPrice: i.unitPrice, lineNet: net.get(i.id) ?? i.totalPrice, returned: Math.min(i.quantity, already.get(i.id) ?? 0) })),
    returns: returns.map(r => ({ id: r.id, at: r.createdAt, amount: r.refundAmount, reason: r.reason, refund: parseJson(r.refundJson), items: r.items.map(x => ({ name: names.get(x.orderItemId) ?? 'Item', quantity: x.quantity, condition: x.condition })) })),
  }
}

export async function findSaleForReturn(rawNumber: unknown) {
  const order = await db.order.findFirst({ where: { orderNumber: cleanNumber(rawNumber), channel: POS_CHANNEL }, include: SALE_INCLUDE })
  return order ? saleView(order) : null
}

// POS sales bought with this phone number in the last 180 days (the cashier types the whole number; only masked
// numbers come back), newest first.
export async function findSalesByPhone(rawPhone: unknown) {
  const typed = String(rawPhone ?? '').trim().slice(0, 40)
  const country = (await getStoreIdentity().catch(() => ({ country: 'Lebanon' }))).country
  if (!internationalPhone(typed, country)) throw userError('Type the customer’s whole phone number.')
  const since = new Date(Date.now() - 180 * 24 * 3600 * 1000)
  const recent = await db.order.findMany({ where: { channel: POS_CHANNEL, createdAt: { gte: since }, phone: { not: null } }, orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, orderNumber: true, createdAt: true, grandTotal: true, currency: true, phone: true, shippingAddressJson: true, paymentStatus: true, _count: { select: { items: true } } } })
  return recent.filter(o => orderPhoneMatches(o, typed, country)).slice(0, 10).map(o => ({ number: o.orderNumber, createdAt: o.createdAt, total: o.grandTotal, currency: o.currency, lines: o._count.items, paymentStatus: o.paymentStatus }))
}

// ---- The return itself ----
export type ReturnLineInput = { orderItemId: unknown; quantity: unknown; condition: unknown }
export type ReturnInput = { orderNumber: unknown; items: unknown; reason: unknown; note?: unknown; expectedValue?: unknown }

function readLines(raw: unknown) {
  const list = Array.isArray(raw) ? raw as ReturnLineInput[] : []
  if (!list.length) throw userError('Choose what the customer is bringing back.')
  if (list.length > MAX_RETURN_LINES) throw userError('Too many lines in one return.')
  return list.map(l => {
    const condition = String(l?.condition ?? '') as ReturnCondition
    if (!RETURN_CONDITIONS.includes(condition)) throw userError('Say whether each item can go back on the shelf or is damaged.')
    return { orderItemId: String(l?.orderItemId ?? '').slice(0, 64), quantity: Math.floor(Number(l?.quantity)), condition }
  })
}
function readReason(input: ReturnInput) {
  const reason = String(input.reason ?? '').trim().slice(0, 300)
  if (reason.length < 3) throw userError('Choose or write the reason for the return.')
  return { reason, note: String(input.note ?? '').trim().slice(0, 500) || null }
}

// The value of a return on an order as it stands: what the chosen units were paid, never more than is left to refund.
// Throws when the units are not on the sale or were already returned.
export async function returnValue(client: any, order: any, lines: ReturnType<typeof readLines>) {
  const already = await alreadyReturnedQuantities(client, order.id, order.orderNumber)
  const normalized = normalizeReturnItems(order as ReturnableOrder, lines.map(l => ({ orderItemId: l.orderItemId, quantity: l.quantity })), already)
  const net = lineNetValues(order.items, order.subtotal, order.discountTotal)
  let value = 0
  for (const n of normalized) value += unitsRefund(net.get(n.orderItemId) ?? 0, n.item.quantity, already.get(n.orderItemId) ?? 0, n.quantity)
  return { value: Math.min(value, remainingRefundable(order as ReturnableOrder)), normalized }
}

function checkSale(order: any) {
  if (!order) throw userError('No POS sale has that receipt number.', 404)
  if (order.channel !== POS_CHANNEL) throw userError('That is an online order: return it from Admin › Returns.')
  if (!['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)) throw userError(order.paymentStatus === 'REFUNDED' ? 'This sale was already refunded in full.' : 'This sale was not paid, so nothing can be refunded.', 409)
}

// Checked before the transaction: the sale, the lines, the value the POS showed, and the manager's approval when the
// value is at or above the shop's limit. The same value is worked out again inside the transaction.
export async function prepareReturn(actor: Actor, input: ReturnInput, approval: Approval) {
  const lines = readLines(input.items)
  const { reason, note } = readReason(input)
  const order = await db.order.findFirst({ where: { orderNumber: cleanNumber(input.orderNumber), channel: POS_CHANNEL }, include: SALE_INCLUDE })
  checkSale(order)
  const { value, normalized } = await returnValue(db, order, lines)
  if (value <= 0) throw userError('Nothing is left to refund on this sale.', 409)
  // A gift card sold here is money on a card: it is not returned at the POS (its balance may already be spent).
  const giftProducts = await db.product.count({ where: { id: { in: normalized.map(n => n.item.productId) }, giftCard: true } })
  if (giftProducts) throw userError('A gift card cannot be returned at the POS. The owner can stop the card in Admin › Gift cards.', 409)
  if (input.expectedValue === undefined || Math.round(Number(input.expectedValue)) !== value)
    throw userError(`This return is worth ${(value / 100).toFixed(2)} now. Check the items and try again.`, 409, 'RETURN_CHANGED')
  const limit = await getReturnApproval()
  const approvedBy = value >= limit ? await approverFor(actor, approval) : null
  return { lines, reason, note, orderNumber: order!.orderNumber, value, approvedBy, paymentMethod: order!.paymentMethod as string }
}
export type PreparedReturn = Awaited<ReturnType<typeof prepareReturn>>

// Exchange credit (items swapped for others) is not money given back; coins and on account were never money paid.
const NOT_MONEY = new Set(['ON_ACCOUNT', 'COINS'])
const isMoney = (m: string) => !NOT_MONEY.has(m) && m !== 'EXCHANGE'

// A return of a sale paid partly with coins or on account, given back in money: the money part goes back the way the
// cashier chose, and what was paid with coins or on account goes back there (the account first, then coins). So a
// one-item sale paid half with coins can still be returned in one go, and coins never turn into cash.
export async function splitRefund(orderNumber: string, value: number, chosen: { part: RefundPart; usdOut: number; lbpOut: number }, opts: { rate: number | null; lbpStep: number }) {
  if (!isMoney(chosen.part.method)) return { parts: [chosen.part], usdOut: chosen.usdOut, lbpOut: chosen.lbpOut }
  const order = await db.order.findFirst({ where: { orderNumber, channel: POS_CHANNEL }, select: { id: true, tendersJson: true } })
  const paid: any[] = parseJson(order?.tendersJson ?? null)?.tenders ?? []
  if (!paid.some(t => NOT_MONEY.has(t.method))) return { parts: [chosen.part], usdOut: chosen.usdOut, lbpOut: chosen.lbpOut }
  const earlier = (await db.returnRequest.findMany({ where: { orderId: order!.id, refundJson: { not: null } }, select: { refundJson: true } })).flatMap(r => parseJson(r.refundJson)?.parts ?? [])
  const total = (list: any[], keep: (m: string) => boolean) => list.filter(p => keep(p.method)).reduce((n, p) => n + p.amount, 0)
  const moneyLeft = Math.max(0, total(paid, isMoney) - total(earlier, isMoney))
  if (value <= moneyLeft) return { parts: [chosen.part], usdOut: chosen.usdOut, lbpOut: chosen.lbpOut }
  const parts: RefundPart[] = []
  let usdOut = 0, lbpOut = 0
  if (moneyLeft > 0) { const money = refundPart(chosen.part.method, moneyLeft, opts); parts.push(money.part); usdOut = money.usdOut; lbpOut = money.lbpOut }
  let rest = value - moneyLeft
  for (const method of ['ON_ACCOUNT', 'COINS'] as const) {
    const left = total(paid, m => m === method) - total(earlier, m => m === method)
    const take = Math.min(rest, Math.max(0, left))
    if (take > 0) { parts.push({ method, amount: take }); rest -= take }
  }
  if (rest > 0) throw userError('This return is worth more than is left to give back on this sale.', 409)
  return { parts, usdOut, lbpOut }
}

// Card and transfer refunds go back the way the customer paid: never more by card than the sale took by card (less
// what went back by card before), and the same for transfers. Cash may be given back for any sale.
async function checkRefundRoute(client: any, order: any, parts: RefundPart[]) {
  const paid = parseJson(order.tendersJson)?.tenders ?? []
  const earlier = await client.returnRequest.findMany({ where: { orderId: order.id, refundJson: { not: null } }, select: { refundJson: true } })
  if (parts.some(p => p.method === 'STORE_CREDIT') && !order.userId) throw userError('This sale has no customer account, so store credit cannot be given. Refund another way.', 409)
  // Paid on account or with coins (docs/pos-on-account-2026-12.md, docs/pos-coupons-loyalty-2026-12.md): what was not paid
  // with money cannot come back as money (coins would turn into cash). Only what was really paid can be given back
  // another way; the rest goes back where it came from (createPosReturn splits it so).
  const sum = (list: any[], keep: (m: string) => boolean) => list.filter(p => keep(p.method)).reduce((n, p) => n + p.amount, 0)
  const earlierParts = earlier.flatMap((r: any) => parseJson(r.refundJson)?.parts ?? [])
  if (sum(paid, m => NOT_MONEY.has(m)) > 0) {
    const paidOther = sum(paid, isMoney)
    const backOther = sum(earlierParts, isMoney)
    const nowOther = sum(parts, isMoney)
    if (nowOther > paidOther - backOther) throw userError(paidOther - backOther > 0 ? `This sale was paid partly with coins or on account: only ${((paidOther - backOther) / 100).toFixed(2)} can be given back as money.` : 'This sale was paid with coins or on account: the refund goes back the same way.', 409)
  }
  if (parts.some(p => p.method === 'ON_ACCOUNT') && !order.userId) throw userError('This sale has no customer account. Refund another way.', 409)
  if (parts.some(p => p.method === 'COINS') && !order.userId) throw userError('This sale has no customer account, so coins cannot be given back. Refund another way.', 409)
  for (const method of ['CARD', 'BANK_TRANSFER', 'GIFT_CARD', 'ON_ACCOUNT', 'COINS'] as const) {
    const now = parts.filter(p => p.method === method).reduce((sum, p) => sum + p.amount, 0)
    if (!now) continue
    const took = paid.filter((t: any) => t.method === method).reduce((sum: number, t: any) => sum + t.amount, 0)
    const back = earlier.flatMap((r: any) => parseJson(r.refundJson)?.parts ?? []).filter((p: any) => p.method === method).reduce((sum: number, p: any) => sum + p.amount, 0)
    if (now > took - back) throw userError(took - back > 0 ? `Only ${((took - back) / 100).toFixed(2)} can go back by ${MONEY_LABEL[method].toLowerCase()} on this sale. Give the rest in cash.` : `This sale was not paid by ${MONEY_LABEL[method].toLowerCase()}. Give the money back in cash.`, 409)
  }
}

// Writes a return inside the caller's transaction, on a shift the caller has locked. `parts` is how the value went
// back (cash, card, transfer, or as credit on an exchange sale); `drawer` is what left the drawer for it.
export async function writeReturn(tx: any, args: { actor: Actor; shiftId: string; prepared: PreparedReturn; parts: RefundPart[]; drawer: { usdOut: number; lbpOut: number }; rate: number | null; clientRef: string | null; exchangeOrderNumber?: string | null }) {
  const { actor, prepared } = args
  const order = await tx.order.findFirst({ where: { orderNumber: prepared.orderNumber, channel: POS_CHANNEL }, include: SALE_INCLUDE })
  checkSale(order)
  // Worked out again on the order as it stands now: a return made a moment ago on another POS counts.
  const { value, normalized } = await returnValue(tx, order, prepared.lines)
  if (value !== prepared.value) throw userError(`This return is worth ${(value / 100).toFixed(2)} now: another return was just made on this sale. Check it and try again.`, 409, 'RETURN_CHANGED')
  if (args.parts.reduce((sum, p) => sum + p.amount, 0) !== value) throw new Error('Refund parts do not add up to the return value')
  await checkRefundRoute(tx, order, args.parts)
  // Two returns of the same sale at the same moment: the second waits here, then finds the order changed and stops.
  const guarded = await tx.order.updateMany({ where: { id: order.id, updatedAt: order.updatedAt }, data: { updatedAt: new Date() } })
  if (guarded.count !== 1) throw userError('Another return was just made on this sale. Look it up again.', 409, 'RETURN_CHANGED')
  if (args.drawer.usdOut || args.drawer.lbpOut) {
    // Never more cash out than the drawer should hold.
    const shift = await tx.posShift.findUnique({ where: { id: args.shiftId } })
    const summary = await summarize(tx, shift)
    if (args.drawer.usdOut > summary.expectedUsd) throw userError(`The drawer should only hold $${(summary.expectedUsd / 100).toFixed(2)}. Refund another way.`, 409)
    if (args.drawer.lbpOut > summary.expectedLbp) throw userError(`The drawer should only hold ${summary.expectedLbp.toLocaleString('en-US')} LBP. Refund another way.`, 409)
  }

  const byItem = new Map<string, { sellable: number; damaged: number }>()
  for (const l of prepared.lines) { const e = byItem.get(l.orderItemId) ?? { sellable: 0, damaged: 0 }; if (l.condition === 'SELLABLE') e.sellable += l.quantity; else e.damaged += l.quantity; byItem.set(l.orderItemId, e) }
  const cashierName = actor.name?.trim() || actor.email
  const returnRequest = await tx.returnRequest.create({ data: {
    orderId: order.id, customerId: order.userId, status: 'REFUNDED', reason: prepared.reason, notes: prepared.note,
    refundAmount: value, restock: [...byItem.values()].some(e => e.sellable > 0), receivedAt: new Date(), refundedAt: new Date(),
    posShiftId: args.shiftId, cashierId: actor.id, approvedById: prepared.approvedBy?.id ?? null, clientRef: args.clientRef,
    refundJson: JSON.stringify({ parts: args.parts, drawer: args.drawer, rate: args.rate, exchangeOrderNumber: args.exchangeOrderNumber ?? null }),
    items: { create: [...byItem.entries()].flatMap(([orderItemId, e]) => {
      const item = normalized.find(n => n.orderItemId === orderItemId)!.item
      return [['SELLABLE', e.sellable], ['DAMAGED', e.damaged]].filter(([, q]) => (q as number) > 0).map(([condition, quantity]) => ({ orderItemId, productId: item.productId, variantId: item.variantId, quantity: quantity as number, condition: condition as string }))
    }) },
  } })
  // Sellable items back on the shelf, each with a stock movement on the sale's number. Damaged items are not.
  const restocked = new Set<string>()
  let shopLocationId: string | null | undefined
  for (const [orderItemId, e] of byItem) {
    if (!e.sellable) continue
    const item = normalized.find(n => n.orderItemId === orderItemId)!.item
    const dedicated = await tx.inventoryItem.findMany({ where: { productId: item.productId, variantId: item.variantId || null }, orderBy: { id: 'asc' } })
    const rows = dedicated.length ? dedicated : item.variantId ? await tx.inventoryItem.findMany({ where: { productId: item.productId, variantId: null }, orderBy: { id: 'asc' } }) : []
    if (!rows.length) continue // A product without stock tracking: nothing to put back.
    // With a shop location (lib/shop-stock.ts), the item goes back on the shop's shelf, never the website's: onto the
    // shop's row, made if the shop had none for it yet.
    if (shopLocationId === undefined) shopLocationId = await getShopLocationId(tx)
    let target = shopLocationId ? rows.find((r: any) => r.locationId === shopLocationId) : rows[0]
    if (!target) target = await tx.inventoryItem.create({ data: { productId: item.productId, variantId: dedicated.length ? (item.variantId || null) : null, locationId: shopLocationId, quantity: 0, reserved: 0 } })
    await tx.inventoryItem.update({ where: { id: target.id }, data: { quantity: { increment: e.sellable } } })
    await tx.inventoryMovement.create({ data: { inventoryId: target.id, type: 'RETURN', quantity: e.sellable, reason: `POS return ${returnRequest.id} (${item.name}): ${prepared.reason}`.slice(0, 1000), referenceId: order.orderNumber } })
    restocked.add(target.id)
  }
  // Store credit goes to the customer's account; a gift card refund goes back onto the card that paid.
  for (const part of args.parts) {
    if (part.method === 'STORE_CREDIT') await creditStoreCredit(tx, { userId: order.userId, amount: part.amount, currency: order.currency, returnId: returnRequest.id, orderNumber: order.orderNumber })
    if (part.method === 'ON_ACCOUNT') await creditAccount(tx, { userId: order.userId, amount: part.amount, currency: order.currency, returnId: returnRequest.id, orderNumber: order.orderNumber, shiftId: args.shiftId, actorId: actor.id })
    if (part.method === 'COINS') await refundCoins(tx, { userId: order.userId, coins: part.amount, returnId: returnRequest.id, orderNumber: order.orderNumber })
    if (part.method === 'GIFT_CARD') {
      const card = (parseJson(order.tendersJson)?.tenders ?? []).find((t: any) => t.method === 'GIFT_CARD' && t.giftCardId)
      if (!card) throw userError('This sale was not paid by gift card. Refund another way.', 409)
      await creditGiftCard(tx, { giftCardId: card.giftCardId, amount: part.amount })
    }
  }
  // Coins earned on this sale (docs/pos-coupons-loyalty-2026-12.md): those earned on the value coming back are taken
  // off again, never more than were earned and never below the customer's balance.
  const loyalty = parseJson(order.tendersJson)?.loyalty
  if (order.userId && loyalty?.earned) await clawBackEarned(tx, { userId: order.userId, returnId: returnRequest.id, orderNumber: order.orderNumber, earned: Number(loyalty.earned) || 0, earnBase: order.grandTotal, returnedValue: value })
  const refundedBefore = order.grandTotal - remainingRefundable(order as ReturnableOrder)
  await tx.paymentTransaction.create({ data: { orderId: order.id, provider: 'pos', externalId: null, status: 'refunded', amount: value, currency: order.currency, rawJson: JSON.stringify({ returnId: returnRequest.id, parts: args.parts, cashierId: actor.id }) } })
  const paymentStatus = refundedBefore + value >= order.grandTotal ? 'REFUNDED' : 'PARTIALLY_REFUNDED'
  const how = args.parts.map(p => p.method === 'CASH_LBP' ? `${MONEY_LABEL[p.method]} ${(p.lbp ?? 0).toLocaleString('en-US')}` : `${MONEY_LABEL[p.method]} ${(p.amount / 100).toFixed(2)}`).join(', ')
  const what = normalized.map(n => { const e = byItem.get(n.orderItemId)!; return `${n.item.name} × ${n.quantity}${e.damaged ? ` (${e.damaged} damaged)` : ''}` }).join(', ')
  await tx.order.update({ where: { id: order.id }, data: { paymentStatus, status: paymentStatus === 'REFUNDED' ? 'REFUNDED' : order.status, events: { create: { status: paymentStatus, message: `Returned at the POS by ${cashierName}: ${what}. ${args.exchangeOrderNumber ? `Exchanged on sale #${args.exchangeOrderNumber}. ` : ''}Refunded ${(value / 100).toFixed(2)} ${order.currency}: ${how}.${prepared.approvedBy && !prepared.approvedBy.self ? ` Approved by ${prepared.approvedBy.name}.` : ''}` } } } })
  return { returnRequest, value, restocked: [...restocked], orderId: order.id }
}

// The staff activity log entry, written once the return is kept.
export async function auditReturn(actor: Actor, result: { returnRequest: any; value: number; orderId: string }, prepared: PreparedReturn, parts: RefundPart[], exchangeOrderNumber?: string | null) {
  await audit(actor.id, 'pos.returned', 'Order', result.orderId, { returnId: result.returnRequest.id, orderNumber: prepared.orderNumber, value: result.value, parts, approvedById: prepared.approvedBy?.id ?? null, items: prepared.lines, exchangeOrderNumber: exchangeOrderNumber ?? null })
}

// A return on its own: the money goes back in one way, from this cashier's open register.
export async function createPosReturn(actor: Actor, body: ReturnInput & { clientRef: unknown; terminalId: unknown; refundMethod: unknown; rate?: unknown; approval?: Approval }, terminalId: string) {
  const clientRef = validClientRef(body.clientRef)
  if (!clientRef) throw userError('This return has no reference. Start it again.')
  const existing = await db.returnRequest.findUnique({ where: { clientRef } })
  if (existing) {
    if (existing.cashierId !== actor.id) throw userError('This return reference belongs to another cashier. Start it again.', 409, 'REF_TAKEN')
    return { returnRequest: existing, replay: true, refund: parseJson(existing.refundJson) }
  }
  const prepared = await prepareReturn(actor, body, body.approval)
  const [rate, lbpStep] = await Promise.all([currentRate(), getLbpStep()])
  if (body.refundMethod === 'CASH_LBP' && (!rate || Math.round(Number(body.rate)) !== rate.lbpPerUsd))
    throw userError(rate ? `The exchange rate is now ${rate.lbpPerUsd.toLocaleString('en-US')} LBP per dollar. Check the amount in pounds and try again.` : 'No exchange rate is set: pounds cannot be given back.', 409, 'RATE_CHANGED')
  const chosen = refundPart(body.refundMethod, prepared.value, { rate: rate?.lbpPerUsd ?? null, lbpStep })
  const { parts, usdOut, lbpOut } = await splitRefund(prepared.orderNumber, prepared.value, chosen, { rate: rate?.lbpPerUsd ?? null, lbpStep })
  try {
    const result = await db.$transaction(async (tx: any) => {
      const shift = await lockOpenShift(tx, actor.id, terminalId)
      return writeReturn(tx, { actor, shiftId: shift.id, prepared, parts, drawer: { usdOut, lbpOut }, rate: parts.some(p => p.method === 'CASH_LBP') ? rate!.lbpPerUsd : null, clientRef })
    }, { requireTransaction: true } as any)
    await auditReturn(actor, result, prepared, parts)
    return { returnRequest: result.returnRequest, replay: false, refund: { parts, drawer: { usdOut, lbpOut } }, restocked: result.restocked }
  } catch (error: any) {
    if (error?.code === 'P2002') {
      const again = await db.returnRequest.findUnique({ where: { clientRef } })
      if (again && again.cashierId === actor.id) return { returnRequest: again, replay: true, refund: parseJson(again.refundJson) }
    }
    throw error
  }
}
