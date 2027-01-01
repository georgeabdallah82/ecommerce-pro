import type { CouponEstimate, ShippingQuote } from '@/lib/free-delivery-shared'

// The cart summary's estimate, added up the way checkout charges it (lib/pricing.ts): a saved code that checkout
// accepted replaces the quantity deals (its quote already has everything off); otherwise the quantity-deal saving comes
// off. Delivery is 0 when the banner's rule says it is free, the area's rate once known, else null ("Calculated at
// checkout", and left out of the total). Amounts in cents.
export function cartEstimate({ subtotal, dealSaving, coupon, quote, free }: { subtotal: number; dealSaving: number; coupon: CouponEstimate | null; quote: ShippingQuote | null; free: boolean }) {
  const accepted = coupon && 'afterDiscounts' in coupon ? coupon : null
  const afterDiscounts = accepted ? Math.max(0, Math.min(subtotal, accepted.afterDiscounts)) : Math.max(0, subtotal - Math.max(0, dealSaving))
  const discount = subtotal - afterDiscounts
  const delivery = free || accepted?.freeShipping ? 0 : quote ? Math.max(0, Number(quote.price) || 0) : null
  return { discount, byCode: !!accepted && discount > 0, delivery, total: afterDiscounts + (delivery ?? 0) }
}
