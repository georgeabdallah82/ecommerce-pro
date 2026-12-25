import { db } from '@/lib/prisma'
import { customerPriceList, listPrice as listPriceFor } from '@/lib/price-lists'
import { fulfillOrderStock, reserveStock } from '@/lib/inventory'
import { nextOrderNumber } from '@/lib/order-number'
import { getStoreCurrency } from '@/lib/store-currency'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { runInBackground } from '@/lib/background'
import { userError } from '@/lib/user-error'
import { isUniqueConflict } from '@/lib/error-classify'
import { stockView } from '@/lib/pos-stock'
import { getShopLocationId } from '@/lib/shop-stock'
import { currentRate, getLbpStep } from '@/lib/pos-fx'
import { lockOpenShift } from '@/lib/pos-shift'
import { approverFor, type Approval } from '@/lib/pos-approval'
import { auditReturn, prepareReturn, writeReturn, type ReturnInput } from '@/lib/pos-returns'
import { MONEY_LABEL, refundPart, type RefundPart } from '@/lib/pos-returns-shared'
import { saleCustomer, spendGiftCard, spendStoreCredit } from '@/lib/pos-balances'
import { chargeAccount, needsAccountApproval } from '@/lib/pos-accounts'
import { normalizeCode, priceCoupon, useCoupon, type PosCustomer } from '@/lib/pos-coupons'
import { coinsEarned, earnCoins, getLoyaltyRate, spendCoins } from '@/lib/pos-loyalty'
import { issueGiftCardsForOrder } from '@/lib/gift-cards'

// The shop's till (docs/till-2026-12.md). A sale rung up at the counter becomes an ordinary order, so stock, reports,
// returns and the customer's history all see it, marked channel "pos": paid, handed over and done on the spot.
// Prices always come from the products here, never from the POS's screen; the POS only says what and how many.

export { POS_CHANNEL, TENDER_METHODS, TENDER_LABEL, MAX_LINES, MAX_QUANTITY, discountAmount, settleTenders, primaryMethod, validClientRef } from '@/lib/pos-math'
export type { TenderMethod, Tender, SaleLineInput, DiscountInput } from '@/lib/pos-math'
import { POS_CHANNEL, MAX_LINES, MAX_QUANTITY, discountAmount, settleTenders, primaryMethod, validClientRef, type DiscountInput, type SaleLineInput } from '@/lib/pos-math'

type Cashier = { id: string; name?: string | null; email: string; role: any; permissions?: any }
export type SaleInput = {
  clientRef: unknown; terminalId: unknown; expectedTotal?: unknown; lines: unknown; discount?: DiscountInput; tenders: unknown
  // coupon: a discount code from Admin › Discounts (lib/pos-coupons.ts), instead of a hand-given discount.
  coupon?: unknown
  // accountId: a customer account found at the POS (lib/pos-balances.ts findCustomers): the sale goes to their history,
  // and their store credit can pay. giftCard: the code of a gift card paying part of the sale.
  customer?: { name?: unknown; phone?: unknown; email?: unknown; accountId?: unknown }; note?: unknown; giftCard?: { code?: unknown } | null
  // The LBP rate the POS showed (required when pounds are taken or given), the change currency, and a manager's
  // approval for a discount above the POS's limit.
  rate?: unknown; changeCurrency?: unknown; approval?: Approval
  // An exchange (docs/pos-returns-2026-12.md): items brought back from an earlier POS sale, whose value pays toward
  // this sale. When they are worth more than this sale, the rest goes back to the customer by refundMethod.
  exchange?: ReturnInput & { refundMethod?: unknown; approval?: Approval } | null
}
// A payment recorded on a sale: the POS's tenders, plus the credit of an exchange.
type RecordedTender = { method: string; amount: number; lbp?: number }

// ---- Settings (Admin › POS) ----
export const DISCOUNT_LIMIT_KEY = 'pos.discountLimitPercent'
export const DEFAULT_DISCOUNT_LIMIT = 20
export function parseDiscountLimit(raw: unknown): number {
  const n = Math.round(Number(raw))
  return raw === undefined || raw === null || raw === '' || !Number.isFinite(n) ? DEFAULT_DISCOUNT_LIMIT : Math.max(0, Math.min(100, n))
}
export async function getDiscountLimit(): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: DISCOUNT_LIMIT_KEY } }).catch(() => null)
  return parseDiscountLimit(row?.value)
}
// The owner is not held to the POS's discount limit; everyone else with the discount permission is.
export function discountLimitFor(user: { role?: string }, limit: number): number | null {
  return user.role === 'SUPER_ADMIN' ? null : limit
}

// The POS's terminal: a random name the POS's browser keeps (components/pos-till.tsx). Not a secret: it ties a sale
// reference to the POS that made it, so another POS or cashier can never claim (or read) that sale.
export function validTerminalId(id: unknown): string | null {
  const value = String(id ?? '').trim()
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null
}

// ---- Pricing a cart (the POS's check before payment, and the sale itself) ----
export type CartProblem = { key: string; productId: string; variantId: string | null; kind: 'gone' | 'not_for_sale' | 'gift_card' | 'choose_option' | 'no_option' | 'stock'; message: string; available?: number }
// listPrice: the product's own price; unitPrice is lower when the price was changed at the POS (override).
export type PricedLine = { key: string; productId: string; variantId: string | null; name: string; sku: string; quantity: number; unitPrice: number; listPrice: number; ownPrice: number; priceList: string | null; totalPrice: number; pool: string | null; available: number | null; giftCard: boolean; override: { reason: string } | null }

function normalizeLines(raw: unknown) {
  const list = Array.isArray(raw) ? raw as SaleLineInput[] : []
  if (!list.length) throw userError('The cart is empty.')
  if (list.length > MAX_LINES) throw userError(`A sale can have at most ${MAX_LINES} lines.`)
  const merged = new Map<string, { key: string; productId: string; variantId: string | null; quantity: number; price: number | null; reason: string }>()
  for (const line of list) {
    const productId = String(line?.productId || '')
    const variantId = line?.variantId ? String(line.variantId) : null
    const quantity = Math.floor(Number(line?.quantity))
    if (!productId || productId.length > 64) throw userError('A line in the cart has no product.')
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw userError(`Quantity must be between 1 and ${MAX_QUANTITY}.`)
    const key = `${productId}:${variantId ?? ''}`
    const next = (merged.get(key)?.quantity ?? 0) + quantity
    if (next > MAX_QUANTITY) throw userError(`Quantity must be between 1 and ${MAX_QUANTITY}.`)
    const raw = line?.price
    const price = raw === undefined || raw === null || raw === '' as any ? null : Math.round(Number(raw))
    if (price !== null && (!Number.isSafeInteger(price) || price < 0)) throw userError('A changed price must be 0 or more.')
    merged.set(key, { key, productId, variantId, quantity: next, price: price ?? merged.get(key)?.price ?? null, reason: String(line?.reason ?? merged.get(key)?.reason ?? '').trim().slice(0, 200) })
  }
  return [...merged.values()]
}

export async function priceCart(rawLines: unknown, rawDiscount: DiscountInput, opts: { canDiscount: boolean; discountLimit: number | null }, extra: { coupon?: unknown; customer?: PosCustomer } = {}) {
  // Changing a price needs the discount permission; a manager approves it when the sale is recorded (createPosSale).
  const lines = normalizeLines(rawLines)
  const products = await db.product.findMany({ where: { id: { in: [...new Set(lines.map(l => l.productId))] } }, include: { variants: true, inventory: true } })
  const shopLocationId = await getShopLocationId()
  const byId = new Map(products.map(p => [p.id, p]))
  // The customer on the sale: their price list (docs/price-lists-2026-12.md) gives the price they pay.
  const customerList = await customerPriceList(extra.customer?.userId)
  const problems: CartProblem[] = []
  const priced: PricedLine[] = []
  const demand: Record<string, number> = {}
  for (const line of lines) {
    const product = byId.get(line.productId)
    const base = { key: line.key, productId: line.productId, variantId: line.variantId }
    if (!product) { problems.push({ ...base, kind: 'gone', message: 'A product in the cart no longer exists. Remove it.' }); continue }
    if (product.status !== 'ACTIVE') { problems.push({ ...base, kind: 'not_for_sale', message: `${product.name} is not for sale right now (${product.status === 'DRAFT' ? 'draft' : 'archived'}). Remove it.` }); continue }
    const variant = line.variantId ? product.variants.find(v => v.id === line.variantId) : undefined
    if (line.variantId && !variant) { problems.push({ ...base, kind: 'no_option', message: `That option of ${product.name} no longer exists. Remove it and choose again.` }); continue }
    if (!line.variantId && product.variants.length > 0) { problems.push({ ...base, kind: 'choose_option', message: `Choose an option for ${product.name}.` }); continue }
    const stock = stockView(product, shopLocationId)
    const pool = stock.unlimited ? null : (variant ? stock.variantPools[variant.id] : stock.productPool) ?? null
    const ownPrice = variant?.price ?? product.basePrice
    const fromList = listPriceFor(customerList, { productId: product.id, variantId: variant?.id ?? null, ownPrice })
    const listPrice = fromList.price
    // A price changed at the POS: only lower than the product's own, with a reason, by staff who may give discounts.
    let unitPrice = listPrice, override: { reason: string } | null = null
    if (line.price !== null && line.price !== listPrice) {
      if (!opts.canDiscount) throw userError('You cannot change prices at the POS. Ask a manager.', 403, 'OVERRIDE_NOT_ALLOWED')
      if (line.price > listPrice) throw userError(`${product.name}: a changed price must be lower than ${(listPrice / 100).toFixed(2)}.`)
      if (line.reason.length < 3) throw userError(`${product.name}: say why the price was changed.`)
      unitPrice = line.price; override = { reason: line.reason }
    }
    priced.push({ ...base, name: product.name + (variant ? ` — ${variant.name}` : ''), sku: variant?.sku ?? product.sku, quantity: line.quantity, unitPrice, listPrice, ownPrice, priceList: fromList.fromList ? customerList!.name : null, override, totalPrice: unitPrice * line.quantity, pool, available: pool ? stock.pools[pool] ?? 0 : null, giftCard: product.giftCard })
    if (pool) demand[pool] = (demand[pool] ?? 0) + line.quantity
  }
  // Options that share the product's stock are checked together: two lines may not each take the same units.
  const reported = new Set<string>()
  for (const line of priced) {
    if (!line.pool || line.available === null || demand[line.pool] <= line.available || reported.has(line.pool)) continue
    reported.add(line.pool)
    const sharing = priced.filter(l => l.pool === line.pool).length > 1
    problems.push({ key: line.key, productId: line.productId, variantId: line.variantId, kind: 'stock', available: line.available, message: line.available <= 0 ? `${line.name} is out of stock.` : `Only ${line.available} of ${sharing ? line.name.split(' — ')[0] : line.name} on the shelf${sharing ? ' (its options share them)' : ''}.` })
  }
  const subtotal = priced.reduce((sum, l) => sum + l.totalPrice, 0)
  const wantsDiscount = !!rawDiscount && Number(rawDiscount.value) > 0
  if (wantsDiscount && !opts.canDiscount) throw userError('You cannot give discounts at the POS. Ask a manager.', 403, 'DISCOUNT_NOT_ALLOWED')
  const discount = wantsDiscount ? discountAmount(subtotal, { type: rawDiscount!.type === 'percent' ? 'percent' : 'amount', value: Number(rawDiscount!.value) }) : 0
  if (discount > 0 && opts.discountLimit !== null && subtotal > 0 && discount * 100 > subtotal * opts.discountLimit)
    throw userError(`The most you can give at the POS is ${opts.discountLimit}% (${(Math.floor(subtotal * opts.discountLimit / 100) / 100).toFixed(2)} on this sale). Ask the owner for more.`, 403, 'DISCOUNT_LIMIT')
  const overrides = priced.filter(l => l.override).map(l => ({ key: l.key, name: l.name, from: l.listPrice, to: l.unitPrice, quantity: l.quantity, reason: l.override!.reason }))
  // A discount code (docs/pos-coupons-loyalty-2026-12.md): one or the other, never both. Any cashier may use a code: its
  // rules were set by the owner, so it needs no discount permission or manager.
  const coupon = normalizeCode(extra.coupon) && !problems.length ? await priceCoupon(extra.coupon, priced, subtotal, extra.customer ?? {}) : null
  if (coupon && wantsDiscount) throw userError('Use either a discount code or a discount you give, not both.', 409, 'COUPON_AND_DISCOUNT')
  const off = coupon ? coupon.discount : discount
  return { lines: priced, problems, subtotal, discount: off, total: subtotal - off, overrides, coupon, priceList: customerList ? customerList.name : null }
}

// ---- Recording a sale ----
export async function createPosSale(cashier: Cashier, input: SaleInput, opts: { canDiscount: boolean; discountLimit: number | null; canApprove?: boolean }) {
  const clientRef = validClientRef(input.clientRef)
  if (!clientRef) throw userError('This sale has no reference. Start the sale again.')
  const terminalId = validTerminalId(input.terminalId)
  if (!terminalId) throw userError('This POS has no name. Reload the POS and try again.')
  // Already recorded (a retry after a dropped connection, or a double tap): the same order, not a second one. A
  // reference belongs to the cashier and till that made it: anyone else gets a refusal, not that sale's details.
  const existing = await db.order.findUnique({ where: { clientRef } })
  if (existing) return replayOf(existing, cashier.id, terminalId)

  // The customer found at the POS (their account), read first: a once-per-customer or first-order code checks them.
  const account = await saleCustomer(input.customer?.accountId)
  const couponCustomer: PosCustomer = { userId: account?.id ?? null, phone: String(input.customer?.phone ?? '').trim() || null, email: String(input.customer?.email ?? '').trim().toLowerCase() || null }
  // A discount above the limit goes through only with a manager's PIN (or for staff who may approve).
  let discountApprovedBy: { id: string; name: string; self: boolean } | null = null
  let priced
  try { priced = await priceCart(input.lines, input.discount, opts, { coupon: input.coupon, customer: couponCustomer }) }
  catch (error: any) {
    if (error?.code !== 'DISCOUNT_LIMIT' || (!input.approval && !opts.canApprove)) throw error
    discountApprovedBy = await approverFor(cashier, input.approval)
    priced = await priceCart(input.lines, input.discount, { ...opts, discountLimit: null }, { coupon: input.coupon, customer: couponCustomer })
  }
  if (priced.problems.length) throw userError(priced.problems[0].message, 409, 'CART_CHANGED')
  // Prices changed at the POS: a manager approves (staff who may approve do it themselves). One approval covers a
  // discount above the limit and the changed prices on the same sale.
  const overrideApprovedBy = priced.overrides.length ? discountApprovedBy ?? await approverFor(cashier, input.approval) : null
  // What the cashier showed the customer must be what is charged: a price changed since the cart was checked is
  // refused, and the POS shows the new prices before taking payment again.
  if (input.expectedTotal === undefined || Math.round(Number(input.expectedTotal)) !== priced.total)
    throw userError(`The total is now ${(priced.total / 100).toFixed(2)}: prices changed since the cart was checked. Review the cart and charge again.`, 409, 'PRICE_CHANGED')
  // An exchange: the items coming back are checked (and approved when worth enough) before anything is written; their
  // value is the credit toward this sale.
  const exchange = input.exchange ? await prepareReturn(cashier, input.exchange, input.exchange.approval) : null
  const credit = exchange?.value ?? 0
  const due = priced.total - credit
  // Pounds count at the rate in force now, which must be the one the POS showed the customer.
  const [rate, lbpStep] = await Promise.all([currentRate(), getLbpStep()])
  const changeCurrency = input.changeCurrency === 'LBP' ? 'LBP' : 'USD'
  const usesLbp = due > 0 ? changeCurrency === 'LBP' || (Array.isArray(input.tenders) && input.tenders.some((t: any) => t?.method === 'CASH_LBP')) : due < 0 && input.exchange?.refundMethod === 'CASH_LBP'
  if (usesLbp && (!rate || Math.round(Number(input.rate)) !== rate.lbpPerUsd))
    throw userError(rate ? `The exchange rate is now ${rate.lbpPerUsd.toLocaleString('en-US')} LBP per dollar. Check the amounts in pounds and charge again.` : 'No exchange rate is set: pounds cannot be taken.', 409, 'RATE_CHANGED')
  // What is left to pay after the credit is paid as any sale is; when the credit covers it all, nothing is taken, and
  // the credit left over goes back to the customer.
  const settlement = due > 0 ? settleTenders(due, input.tenders, { rate: rate?.lbpPerUsd ?? null, lbpStep, changeCurrency })
    : { tenders: [], cashReceived: 0, change: 0, changeCurrency: 'USD' as const, changeLbp: 0, drawer: { usdIn: 0, usdOut: 0, lbpIn: 0, lbpOut: 0 }, rate: rate?.lbpPerUsd ?? null }
  const { cashReceived, change } = settlement
  const back = due < 0 ? refundPart(input.exchange?.refundMethod, -due, { rate: rate?.lbpPerUsd ?? null, lbpStep }) : null
  const tenders: RecordedTender[] = exchange ? [{ method: 'EXCHANGE', amount: Math.min(credit, priced.total) }, ...settlement.tenders] : settlement.tenders
  const returnParts: RefundPart[] = exchange ? [{ method: 'EXCHANGE', amount: Math.min(credit, priced.total) }, ...(back ? [back.part] : [])] : []

  const name = String(input.customer?.name ?? '').trim().slice(0, 120)
  const phone = String(input.customer?.phone ?? '').trim().slice(0, 80) || null
  const email = String(input.customer?.email ?? '').trim().toLowerCase().slice(0, 320)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('That email address does not look right. Leave it empty if the customer has none.')
  // The customer found at the POS, or the account with the email typed (as before).
  const customer = account ?? (email ? await db.user.findUnique({ where: { email }, select: { id: true } }) : null)
  // Balances the store holds: a gift card (its code), or the customer's store credit (their account).
  const giftPaid = settlement.tenders.filter(t => t.method === 'GIFT_CARD').reduce((sum, t) => sum + t.amount, 0)
  const creditPaid = settlement.tenders.filter(t => t.method === 'STORE_CREDIT').reduce((sum, t) => sum + t.amount, 0)
  if (giftPaid && !String(input.giftCard?.code ?? '').trim()) throw userError('Type or scan the gift card code.')
  if (giftPaid && priced.lines.some(l => l.giftCard)) throw userError('A gift card cannot pay for another gift card.')
  if (creditPaid && !account) throw userError('Find the customer first: store credit belongs to their account.')
  // On account (docs/pos-on-account-2026-12.md): only for a customer whose account the shop switched on; above their
  // limit only with a manager's approval (one approval also covers a discount or changed prices on the same sale).
  const accountPaid = settlement.tenders.filter(t => t.method === 'ON_ACCOUNT').reduce((sum, t) => sum + t.amount, 0)
  if (accountPaid && !account) throw userError('Find the customer first: paying later goes on their account.')
  // Loyalty coins (docs/pos-coupons-loyalty-2026-12.md): coins pay like store credit; a customer on the sale earns coins
  // on what they paid with money, at the owner's rate (0 = off).
  const coinsPaid = settlement.tenders.filter(t => t.method === 'COINS').reduce((sum, t) => sum + t.amount, 0)
  if (coinsPaid && !account) throw userError('Find the customer first: coins belong to their account.')
  if (coinsPaid && priced.lines.some(l => l.giftCard)) throw userError('Coins cannot pay for a gift card.')
  const loyaltyRate = account ? await getLoyaltyRate() : 0
  const earned = account ? coinsEarned(settlement.tenders, loyaltyRate) : { base: 0, coins: 0 }
  if (accountPaid && priced.lines.some(l => l.giftCard)) throw userError('A gift card cannot be sold on account.')
  const overLimit = accountPaid ? await needsAccountApproval(account!.id, accountPaid) : null
  let accountApprovedBy = overLimit ? discountApprovedBy ?? overrideApprovedBy : null
  if (overLimit && !accountApprovedBy) {
    // The manager sees why in the PIN box: what the customer will owe, and their limit.
    try { accountApprovedBy = await approverFor(cashier, input.approval) }
    catch (e: any) { if (e?.code === 'APPROVAL_REQUIRED') throw userError(overLimit, 403, 'APPROVAL_REQUIRED'); throw e }
  }
  const note = String(input.note ?? '').trim().slice(0, 1000) || null

  const currency = await getStoreCurrency()
  const orderNumber = await nextOrderNumber()
  const cashierName = cashier.name?.trim() || cashier.email
  const paid = tenders.map(t => t.method === 'CASH_LBP' ? `${MONEY_LABEL[t.method]} ${(t.lbp ?? 0).toLocaleString('en-US')} (${(t.amount / 100).toFixed(2)})` : `${MONEY_LABEL[t.method] ?? t.method} ${(t.amount / 100).toFixed(2)}`).join(', ')
  const changeText = change > 0 ? `; change ${settlement.changeCurrency === 'LBP' ? `${settlement.changeLbp.toLocaleString('en-US')} LBP` : (change / 100).toFixed(2)}` : ''
  const exchangeText = exchange ? ` Exchange for items returned from sale #${exchange.orderNumber} (credit ${(credit / 100).toFixed(2)}${back ? `; ${(back.part.amount / 100).toFixed(2)} given back by ${MONEY_LABEL[back.part.method]}` : ''}).` : ''
  const rateText = settlement.drawer.lbpIn || settlement.changeLbp || back?.lbpOut ? ` Rate ${rate!.lbpPerUsd.toLocaleString('en-US')} LBP/USD.` : ''
  const discountText = discountApprovedBy && !discountApprovedBy.self ? ` Discount approved by ${discountApprovedBy.name}.` : ''
  const overrideText = priced.overrides.length ? ` Price changed: ${priced.overrides.map(o => `${o.name} ${(o.from / 100).toFixed(2)} → ${(o.to / 100).toFixed(2)} (${o.reason})`).join('; ')}${overrideApprovedBy && !overrideApprovedBy.self ? `, approved by ${overrideApprovedBy.name}` : ''}.` : ''
  const address = { firstName: name || 'Walk-in customer', lastName: '', line1: 'Sold in the shop', line2: '', city: '', region: '', postalCode: '', country: '', phone: phone ?? '' }
  const productIds = [...new Set(priced.lines.map(l => l.productId))]

  let order: any, returned: any = null, issued: any[] = []
  try {
    // ONE all-or-nothing database transaction (requireTransaction, lib/prisma.ts): stock is held, the order and its
    // payments are written, and the stock comes off the shelf. If any step fails, none of it is kept, and the POS is
    // told the sale did not go through. It is never run step by step: if a transaction cannot run, the POS is asked
    // to try again, and the same reference makes that retry safe.
    ;({ created: order, returned, issued } = await db.$transaction(async (tx: any) => {
      // The cashier's own open register on this POS, locked for the length of the sale: a closed or suspended
      // register takes no sale, and a close starting now waits for this sale and counts it.
      const shift = await lockOpenShift(tx, cashier.id, terminalId)
      // The exchange's return first: its sellable items are back on the shelf before this sale takes stock (a size
      // swap can take the very item brought back).
      const returned = exchange ? await writeReturn(tx, { actor: cashier, shiftId: shift.id, prepared: exchange, parts: returnParts, drawer: { usdOut: back?.usdOut ?? 0, lbpOut: back?.lbpOut ?? 0 }, rate: back?.part.method === 'CASH_LBP' ? rate!.lbpPerUsd : null, clientRef, exchangeOrderNumber: orderNumber }) : null
      // Stock read inside the transaction: a count read before it may already be out of date when another sale has
      // just taken the same units.
      // Gift card and store credit taken in this same transaction: a balance spent elsewhere a moment ago is refused.
      const gift = giftPaid ? await spendGiftCard(tx, { code: input.giftCard?.code, amount: giftPaid, currency }) : null
      if (creditPaid) await spendStoreCredit(tx, { userId: account!.id, amount: creditPaid, currency, orderNumber })
      if (coinsPaid) await spendCoins(tx, { userId: account!.id, coins: coinsPaid, orderNumber })
      // A discount code at its last use goes to one sale only.
      if (priced.coupon) await useCoupon(tx, priced.coupon)
      const recorded = tenders.map(t => t.method === 'GIFT_CARD' && gift ? { ...t, giftCardId: gift.giftCardId, last4: gift.last4 } : t)
      const byId = new Map<string, any>((await tx.product.findMany({ where: { id: { in: productIds } }, include: { inventory: true } })).map((p: any) => [p.id, p]))
      for (const line of priced.lines) await reserveStock(tx, byId.get(line.productId)!, line.variantId, line.quantity, orderNumber, 'shop')
      const created = await tx.order.create({ data: {
        orderNumber, userId: customer?.id ?? null, email: email || account?.email || '', phone,
        couponCode: priced.coupon?.code ?? null,
        subtotal: priced.subtotal, discountTotal: priced.discount, shippingTotal: 0, taxTotal: 0, grandTotal: priced.total, currency,
        status: 'DELIVERED', paymentStatus: 'PAID', fulfillmentStatus: 'FULFILLED', paymentMethod: settlement.tenders.length ? primaryMethod(settlement.tenders) : (['CASH', 'CARD', 'BANK_TRANSFER'].includes(exchange?.paymentMethod ?? '') ? exchange!.paymentMethod as any : 'CASH'),
        shippingAddressJson: JSON.stringify(address), billingAddressJson: null, shippingMethod: 'In the shop', notes: note,
        channel: POS_CHANNEL, cashierId: cashier.id, terminalId, clientRef, posShiftId: shift.id, lbpRate: rate?.lbpPerUsd ?? null,
        tendersJson: JSON.stringify({ tenders: recorded, cashReceived, change, changeCurrency: settlement.changeCurrency, changeLbp: settlement.changeLbp, drawer: settlement.drawer, rate: settlement.rate, discountApprovedById: discountApprovedBy?.id ?? null, ...(accountPaid ? { accountApprovedById: accountApprovedBy?.id ?? null } : {}), ...(priced.coupon ? { coupon: { code: priced.coupon.code, discount: priced.coupon.discount } } : {}), ...(earned.coins ? { loyalty: { earned: earned.coins, base: earned.base, rate: loyaltyRate } } : {}), ...(priced.overrides.length ? { overrides: priced.overrides.map(({ key, ...o }) => o), overrideApprovedById: overrideApprovedBy?.id ?? null } : {}), ...(exchange ? { exchange: { fromOrderNumber: exchange.orderNumber, returnId: returned!.returnRequest.id, credit, back: back?.part ?? null } } : {}) }),
        // Each unit's cost as it is now (read in this transaction), kept with the sale for the POS reports. Never sent to
        // the POS's screen.
        items: { create: priced.lines.map(l => ({ productId: l.productId, variantId: l.variantId, name: l.name, sku: l.sku, quantity: l.quantity, unitPrice: l.unitPrice, totalPrice: l.totalPrice, unitCost: byId.get(l.productId)?.costPrice ?? null })) },
        events: { create: [{ status: 'DELIVERED', message: `Sold in the shop by ${cashierName}. Paid: ${paid}${changeText}.${exchangeText}${rateText}${discountText}${overrideText}` }] },
        paymentTransactions: { create: settlement.tenders.map(t => ({ provider: t.method === 'ON_ACCOUNT' ? 'pos_account' : 'pos', externalId: null, status: 'paid', amount: t.amount, currency })).concat(exchange ? [{ provider: 'pos_exchange', externalId: returned!.returnRequest.id, status: 'paid', amount: Math.min(credit, priced.total), currency }] : []) },
      } })
      await fulfillOrderStock(tx, created.id)
      if (earned.coins) await earnCoins(tx, { userId: account!.id, coins: earned.coins, orderNumber })
      if (accountPaid) await chargeAccount(tx, { userId: account!.id, amount: accountPaid, currency, orderId: created.id, orderNumber, shiftId: shift.id, actorId: cashier.id, approvedById: accountApprovedBy?.id ?? null })
      if (returned) await tx.returnRequest.update({ where: { id: returned.returnRequest.id }, data: { exchangeOrderId: created.id } })
      // Gift cards sold here become real cards now, in the same transaction (lib/gift-cards.ts, one per line).
      const issued = priced.lines.some(l => l.giftCard) ? await issueGiftCardsForOrder(tx, created.id) : []
      return { created, returned, issued }
    }, { requireTransaction: true } as any))
  } catch (error) {
    // The same sale sent twice at the same moment: the first one recorded it.
    if (isUniqueConflict(error)) {
      const again = await db.order.findUnique({ where: { clientRef } })
      if (again) return replayOf(again, cashier.id, terminalId)
    }
    // Another sale took the last units between this sale's check and its shelf step: nothing was kept (one
    // transaction), and the cashier is told plainly, not with a generic error.
    const shelf = error instanceof Error ? /^Unable to fulfill stock for (.+)$/.exec(error.message) : null
    if (shelf) throw userError(`Not enough stock for ${shelf[1]}: another sale just took it. Check the cart.`, 409, 'CART_CHANGED')
    throw error
  }

  runInBackground(dispatchWebhookEvent('order.created', { id: order.id, orderNumber: order.orderNumber, email: order.email, grandTotal: order.grandTotal, currency: order.currency, status: order.status, paymentStatus: order.paymentStatus }).catch(e => console.error('[webhook] order.created dispatch failed', e)))
  if (exchange && returned) await auditReturn(cashier, returned, exchange, returnParts, order.orderNumber)
  return { order, replay: false, giftCards: issued.map(c => ({ code: c.code, last4: c.last4, balance: c.balance })) }
}

function replayOf(order: any, cashierId: string, terminalId: string) {
  if (order.cashierId !== cashierId || order.terminalId !== terminalId) throw userError('This sale reference belongs to another POS or cashier. Start the sale again.', 409, 'REF_TAKEN')
  return { order, replay: true }
}

// Did a sale go through? For a till that lost the answer (connection dropped after "Complete sale"). Only the cashier
// and till that made the reference learn anything about it.
export async function saleStatus(cashierId: string, rawRef: unknown, rawTerminal: unknown) {
  const clientRef = validClientRef(rawRef), terminalId = validTerminalId(rawTerminal)
  if (!clientRef || !terminalId) throw userError('Unknown sale.')
  const order = await db.order.findUnique({ where: { clientRef }, select: { id: true, orderNumber: true, grandTotal: true, currency: true, cashierId: true, terminalId: true, tendersJson: true } })
  if (!order || order.cashierId !== cashierId || order.terminalId !== terminalId) return { recorded: false as const }
  return { recorded: true as const, order: { id: order.id, orderNumber: order.orderNumber, grandTotal: order.grandTotal, currency: order.currency, ...(order.tendersJson ? JSON.parse(order.tendersJson) : {}) } }
}
