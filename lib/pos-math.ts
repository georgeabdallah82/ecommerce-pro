import { userError } from '@/lib/user-error'

// The POS's arithmetic (lib/pos.ts, components/pos-till.tsx): the same on the counter screen and on the server, so
// what the cashier sees is what gets recorded. No database here: the POS's screen uses it too.

export const POS_CHANNEL = 'pos'
// GIFT_CARD and STORE_CREDIT (docs/pos-retail-2026-12.md) pay from a balance the store holds: a gift card's, or the
// customer's store credit (their wallet). Like card and transfer, they are taken exactly and never give change.
export const TENDER_METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'GIFT_CARD', 'STORE_CREDIT', 'ON_ACCOUNT', 'COINS'] as const
// ON_ACCOUNT: the customer pays later (docs/pos-on-account-2026-12.md); no money is taken now.
// COINS: the customer's loyalty coins, 1 coin per cent (docs/pos-coupons-loyalty-2026-12.md).
export const EXACT_METHODS = ['CARD', 'BANK_TRANSFER', 'GIFT_CARD', 'STORE_CREDIT', 'ON_ACCOUNT', 'COINS'] as const
export type TenderMethod = typeof TENDER_METHODS[number]
// amount: what the tender paid toward the total, in USD cents. lbp: for CASH_LBP, the pounds handed over toward it.
export type Tender = { method: TenderMethod; amount: number; lbp?: number }
// price and reason: a price changed at the POS for this line (Phase 9), lower than the product's own; a manager
// approves it (lib/pos.ts).
export type SaleLineInput = { productId: string; variantId?: string | null; quantity: number; price?: number | null; reason?: string | null }
export const OVERRIDE_REASONS = ['Damaged box', 'Price match', 'Last one / display item', 'Manager decision', 'Other'] as const
export type DiscountInput = { type: 'amount' | 'percent'; value: number } | null | undefined
export type ChangeCurrency = 'USD' | 'LBP'
// What one sale did to the drawer, per currency: cash taken in and change given back.
export type DrawerEffect = { usdIn: number; usdOut: number; lbpIn: number; lbpOut: number }

export const MAX_LINES = 100
export const MAX_QUANTITY = 999
// The largest single amount in pounds the POS takes (a value the database stores safely).
export const MAX_LBP = 2_000_000_000

export const TENDER_LABEL: Record<TenderMethod, string> = { CASH: 'Cash USD', CASH_LBP: 'Cash LBP', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', GIFT_CARD: 'Gift card', STORE_CREDIT: 'Store credit', ON_ACCOUNT: 'On account', COINS: 'Coins' }

// The discount in cents for a basket: a fixed amount or a percentage, never more than the basket.
export function discountAmount(subtotal: number, discount: DiscountInput): number {
  if (!discount || !Number.isFinite(discount.value) || discount.value <= 0) return 0
  const raw = discount.type === 'percent' ? Math.round(subtotal * Math.min(100, discount.value) / 100) : Math.round(discount.value)
  return Math.max(0, Math.min(subtotal, raw))
}

// ---- Lebanese pounds (docs/pos-registers-2026-12.md) ----
// Pounds count toward a USD total at the rate locked for the sale, rounded DOWN to the cent: the store never credits
// more than the pounds are worth. Change in pounds is rounded DOWN to the shop's smallest note step (1,000 by default).
export function lbpToCents(lbp: number, rate: number): number {
  return Math.floor(lbp * 100 / rate)
}
export function centsToLbp(cents: number, rate: number, step = 1): number {
  const exact = Math.floor(cents * rate / 100)
  return step > 1 ? Math.floor(exact / step) * step : exact
}
// A total in pounds for the customer to pay: rounded UP to the note step, so the pounds always cover it.
export function lbpDue(cents: number, rate: number, step = 1): number {
  const exact = Math.ceil(cents * rate / 100)
  return step > 1 ? Math.ceil(exact / step) * step : exact
}

export type SettleOptions = { rate?: number | null; lbpStep?: number; changeCurrency?: ChangeCurrency }
export type Settlement = { tenders: Tender[]; cashReceived: number; change: number; changeCurrency: ChangeCurrency; changeLbp: number; drawer: DrawerEffect; rate: number | null }

// How a sale was paid. Card and transfer amounts are taken as they are and may not exceed what is owed. Cash (dollars
// and pounds together) may be more than what is left; the difference is the change, given in dollars or in pounds.
// Returns what each method paid toward the total (cents, adding up to the total exactly), the cash handed over (in
// cents), the change, and what the sale did to the drawer in each currency. Throws a message for the cashier when it
// does not add up.
export function settleTenders(total: number, input: unknown, opts: SettleOptions = {}): Settlement {
  if (!Number.isSafeInteger(total) || total <= 0) throw userError('The total must be above zero.')
  const list = Array.isArray(input) ? input : []
  if (!list.length) throw userError('Choose how the customer paid.')
  if (list.length > 6) throw userError('Too many payments for one sale.')
  const byMethod = new Map<TenderMethod, number>()
  for (const raw of list) {
    const method = String((raw as any)?.method) as TenderMethod
    const amount = Math.round(Number((raw as any)?.amount))
    if (!TENDER_METHODS.includes(method)) throw userError('Unknown payment method.')
    if (!Number.isSafeInteger(amount) || amount <= 0) throw userError('Each payment needs an amount above zero.')
    if (method === 'CASH_LBP' && amount > MAX_LBP) throw userError('That amount in pounds is too large.')
    byMethod.set(method, (byMethod.get(method) ?? 0) + amount)
  }
  const rate = opts.rate && opts.rate > 0 ? Math.round(opts.rate) : null
  const step = Math.max(1, Math.round(opts.lbpStep ?? 1))
  const lbpIn = byMethod.get('CASH_LBP') ?? 0
  if (lbpIn && !rate) throw userError('Pounds cannot be taken: no exchange rate is set. Ask the owner to set one.')
  const nonCash = EXACT_METHODS.reduce((sum, m) => sum + (byMethod.get(m) ?? 0), 0)
  if (nonCash > total) throw userError('Card, transfer, gift card, store credit, on-account and coin payments are more than the total.')
  const usdIn = byMethod.get('CASH') ?? 0
  const lbpValue = lbpIn ? lbpToCents(lbpIn, rate!) : 0
  const cashOwed = total - nonCash
  // Pounds are rounded down to the cent; up to half a note step short is accepted, as a cashier would.
  const tolerance = lbpIn ? Math.ceil((step / 2) * 100 / rate!) : 0
  const cashValue = usdIn + lbpValue
  if (cashValue + tolerance < cashOwed) throw userError(`Payments are ${((cashOwed - cashValue) / 100).toFixed(2)} short of the total.`)
  const over = Math.max(0, cashValue - cashOwed)
  const changeCurrency: ChangeCurrency = opts.changeCurrency === 'LBP' && rate ? 'LBP' : 'USD'
  // Change in pounds is what the overpayment is worth, down to the note step; in dollars, the cents themselves.
  const changeLbp = changeCurrency === 'LBP' ? centsToLbp(over, rate!, step) : 0
  const change = over
  // Dollars count first toward what cash owes; pounds cover the rest (to the cent, so the parts add up to the total).
  const usdApplied = Math.min(usdIn, cashOwed)
  const lbpApplied = cashOwed - usdApplied
  const tenders: Tender[] = []
  if (usdApplied > 0) tenders.push({ method: 'CASH', amount: usdApplied })
  if (lbpApplied > 0) tenders.push({ method: 'CASH_LBP', amount: lbpApplied, lbp: lbpIn })
  for (const method of EXACT_METHODS) { const amount = byMethod.get(method) ?? 0; if (amount > 0) tenders.push({ method, amount }) }
  const drawer: DrawerEffect = { usdIn, usdOut: changeCurrency === 'USD' ? change : 0, lbpIn, lbpOut: changeLbp }
  return { tenders, cashReceived: cashValue, change, changeCurrency, changeLbp, drawer, rate }
}

// The order's single payment method (an order field): the one that paid most. Cash in either currency is CASH; a gift
// card or store credit (a balance the store holds) is WALLET. The sale's tenders keep the exact methods.
export type PrimaryMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'WALLET'
export function primaryMethod(tenders: Tender[]): PrimaryMethod {
  const byKind = new Map<PrimaryMethod, number>()
  for (const t of tenders) { const kind: PrimaryMethod = t.method === 'CASH_LBP' ? 'CASH' : t.method === 'GIFT_CARD' || t.method === 'STORE_CREDIT' || t.method === 'ON_ACCOUNT' || t.method === 'COINS' ? 'WALLET' : t.method; byKind.set(kind, (byKind.get(kind) ?? 0) + t.amount) }
  return [...byKind.entries()].sort((a, b) => b[1] - a[1] || (a[0] === 'CASH' ? -1 : b[0] === 'CASH' ? 1 : 0))[0]?.[0] ?? 'CASH'
}

// The POS's own reference for a sale: made once when the sale starts, sent again on a retry.
export function validClientRef(ref: unknown): string | null {
  const value = String(ref ?? '').trim()
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null
}
