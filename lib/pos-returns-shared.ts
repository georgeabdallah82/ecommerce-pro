import { userError } from '@/lib/user-error'
import { centsToLbp, TENDER_LABEL, type TenderMethod } from '@/lib/pos-math'

// Returns at the POS (docs/pos-returns-2026-12.md): the arithmetic and the lists, with no database, so the POS's
// screen shows the same refund the server records.

export const RETURN_CONDITIONS = ['SELLABLE', 'DAMAGED'] as const
export type ReturnCondition = typeof RETURN_CONDITIONS[number]
export const CONDITION_LABEL: Record<ReturnCondition, string> = { SELLABLE: 'Back on the shelf', DAMAGED: 'Damaged (not restocked)' }
export const RETURN_REASONS = ['Changed mind', 'Wrong size', 'Wrong item', 'Damaged or faulty', 'Not as described', 'Other'] as const
export const REFUND_METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'STORE_CREDIT', 'GIFT_CARD', 'ON_ACCOUNT', 'COINS'] as const satisfies readonly TenderMethod[]
export type RefundMethod = typeof REFUND_METHODS[number]
// How money went back (or was paid) in a POS return or exchange: the tender labels, plus the exchange credit.
export const MONEY_LABEL: Record<string, string> = { ...TENDER_LABEL, EXCHANGE: 'Exchange credit' }
export const MAX_RETURN_LINES = 100

// What each line of a sale was really paid, in cents: its price less its share of the sale's discount. The shares add
// up to the discount exactly (the last line takes the rounding), so all the lines together give back the total paid.
export function lineNetValues(items: { id: string; totalPrice: number }[], subtotal: number, discountTotal: number): Map<string, number> {
  const out = new Map<string, number>()
  const ordered = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  let left = Math.max(0, Math.min(discountTotal, subtotal))
  ordered.forEach((item, i) => {
    const share = i === ordered.length - 1 ? left : subtotal > 0 ? Math.min(left, Math.round(discountTotal * item.totalPrice / subtotal)) : 0
    left -= share
    out.set(item.id, Math.max(0, item.totalPrice - share))
  })
  return out
}

// The refund for `count` more units of a line of `quantity` units worth `lineNet`, when `already` were returned
// before. Worked out on the running total, so returning a line one unit at a time gives back exactly what it cost.
export function unitsRefund(lineNet: number, quantity: number, already: number, count: number): number {
  if (quantity <= 0 || count <= 0) return 0
  const upTo = (n: number) => Math.round(lineNet * Math.min(n, quantity) / quantity)
  return upTo(already + count) - upTo(already)
}

// Money going back to the customer in one way: dollars as they are; pounds at the rate in force, rounded DOWN to the
// note step (as change is). Card and transfer go back on the bank's machine or by transfer; the POS records them.
// Store credit goes to the customer's account, a gift card refund back onto the card that paid (lib/pos-returns.ts).
export type RefundPart = { method: RefundMethod | 'EXCHANGE'; amount: number; lbp?: number }
export function refundPart(method: unknown, cents: number, opts: { rate: number | null; lbpStep: number }): { part: RefundPart; usdOut: number; lbpOut: number } {
  const m = String(method) as RefundMethod
  if (!REFUND_METHODS.includes(m)) throw userError('Choose how the money goes back to the customer.')
  if (m === 'CASH_LBP') {
    if (!opts.rate) throw userError('No exchange rate is set: pounds cannot be given back.')
    const lbp = centsToLbp(cents, opts.rate, opts.lbpStep)
    return { part: { method: m, amount: cents, lbp }, usdOut: 0, lbpOut: lbp }
  }
  return { part: { method: m, amount: cents }, usdOut: m === 'CASH' ? cents : 0, lbpOut: 0 }
}
