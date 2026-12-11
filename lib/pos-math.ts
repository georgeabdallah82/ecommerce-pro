import { userError } from '@/lib/user-error'

// The till's arithmetic (lib/pos.ts, components/pos-till.tsx): the same on the counter screen and on the server, so
// what the cashier sees is what gets recorded. No database here: the till's screen uses it too.

export const POS_CHANNEL = 'pos'
export const TENDER_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER'] as const
export type TenderMethod = typeof TENDER_METHODS[number]
export type Tender = { method: TenderMethod; amount: number }
export type SaleLineInput = { productId: string; variantId?: string | null; quantity: number }
export type DiscountInput = { type: 'amount' | 'percent'; value: number } | null | undefined

export const MAX_LINES = 100
export const MAX_QUANTITY = 999

export const TENDER_LABEL: Record<TenderMethod, string> = { CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer' }

// The discount in cents for a basket: a fixed amount or a percentage, never more than the basket.
export function discountAmount(subtotal: number, discount: DiscountInput): number {
  if (!discount || !Number.isFinite(discount.value) || discount.value <= 0) return 0
  const raw = discount.type === 'percent' ? Math.round(subtotal * Math.min(100, discount.value) / 100) : Math.round(discount.value)
  return Math.max(0, Math.min(subtotal, raw))
}

// How a sale was paid. Card and transfer amounts are taken as they are and may not exceed what is owed; cash may be
// more than what is left, and the difference is the change. Returns what each method actually paid (cash net of
// change), the cash handed over, and the change. Throws a message for the cashier when it does not add up.
export function settleTenders(total: number, input: unknown): { tenders: Tender[]; cashReceived: number; change: number } {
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
    byMethod.set(method, (byMethod.get(method) ?? 0) + amount)
  }
  const nonCash = (byMethod.get('CARD') ?? 0) + (byMethod.get('BANK_TRANSFER') ?? 0)
  if (nonCash > total) throw userError('Card and transfer payments are more than the total.')
  const cashReceived = byMethod.get('CASH') ?? 0
  const cashOwed = total - nonCash
  if (cashReceived < cashOwed) throw userError(`Payments are ${((cashOwed - cashReceived) / 100).toFixed(2)} short of the total.`)
  const change = cashReceived - cashOwed
  const tenders: Tender[] = TENDER_METHODS
    .map(method => ({ method, amount: method === 'CASH' ? cashOwed : byMethod.get(method) ?? 0 }))
    .filter(t => t.amount > 0)
  return { tenders, cashReceived, change }
}

// The order's single payment method: the one that paid most (cash wins a tie: it is what the drawer counts).
export function primaryMethod(tenders: Tender[]): TenderMethod {
  return [...tenders].sort((a, b) => b.amount - a.amount || (a.method === 'CASH' ? -1 : b.method === 'CASH' ? 1 : 0))[0]?.method ?? 'CASH'
}

// The till's own reference for a sale: made once when the sale starts, sent again on a retry.
export function validClientRef(ref: unknown): string | null {
  const value = String(ref ?? '').trim()
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null
}
