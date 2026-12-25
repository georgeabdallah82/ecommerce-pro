// Returns to suppliers, the parts the screen needs too (docs/supplier-returns-2026-12.md). No database here.

export const REFUND_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD'] as const
export const REFUND_LABELS: Record<(typeof REFUND_METHODS)[number], string> = { CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CARD: 'Card' }

// The return's share of the bill's VAT, capped at what is left of it after earlier returns.
export function returnVat(p: { billTotal: number; billVat: number; vatReturned: number; goods: number }) {
  if (p.billVat <= 0 || p.goods <= 0) return 0
  const billGoods = p.billTotal - p.billVat
  if (billGoods <= 0) return 0
  return Math.max(0, Math.min(p.billVat - p.vatReturned, Math.round(p.billVat * p.goods / billGoods)))
}
