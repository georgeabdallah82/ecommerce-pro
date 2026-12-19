import { parseDeliveryAreas } from '@/lib/storefront-market'

// Pure parts of components/free-delivery.ts (also used by tests): see there for why.

export type ShippingQuote = { price: number; freeAbove?: number | null }

// Cents from which delivery is free for this rate: 0 when it is always free, null when it never is. The same rule as
// checkout (lib/pricing.ts calculateShipping).
export function freeDeliveryFrom(rate: ShippingQuote | null): number | null {
  if (!rate) return null
  if (Number(rate.price) <= 0) return 0
  return Number(rate.freeAbove) > 0 ? Number(rate.freeAbove) : null
}

// The store's first delivery area (Theme settings > Delivery bar), which the product page assumes until one is picked.
export function firstDeliveryArea(theme: any): string {
  if (theme?.design !== 'market' || theme?.delivery?.enabled === false) return ''
  return parseDeliveryAreas(theme?.delivery?.areas)[0]?.name || ''
}

// What a saved discount code does to the order, from checkout's own quote (/api/checkout/quote): the subtotal after
// discounts, and whether the code makes delivery free. `error` when checkout would turn the code down: checkout then
// takes it off and the automatic discounts (quantity deals) apply again.
export type CouponEstimate = { afterDiscounts: number; freeShipping: boolean } | { error: string }

export function couponEstimateFromQuote(data: any): CouponEstimate | null {
  if (data?.couponError) return { error: String(data.couponError) }
  if (typeof data?.subtotal !== 'number') return null
  return { afterDiscounts: Math.max(0, data.subtotal - Math.max(0, Number(data.discount) || 0)), freeShipping: !!data.freeShipping }
}

// How far the cart is from free delivery, by checkout's rule (lib/pricing.ts calculateShipping compares the delivery
// rate's free-above amount with the subtotal after discounts). A code replaces the automatic discounts at checkout,
// so with an accepted code its quote decides; otherwise the quantity-deal saving is taken off the subtotal.
// `threshold` null: the free-delivery amount isn't known (or delivery is never free), so nothing is promised.
export function freeDeliveryProgress(threshold: number | null, subtotal: number, dealSaving: number, coupon: CouponEstimate | null) {
  const accepted = coupon && 'afterDiscounts' in coupon ? coupon : null
  if (accepted?.freeShipping) return { known: true, free: subtotal > 0, remaining: 0, progress: 100, byCode: true }
  if (threshold === null) return { known: false, free: false, remaining: 0, progress: 0, byCode: false }
  const basis = accepted ? accepted.afterDiscounts : Math.max(0, subtotal - dealSaving)
  const remaining = Math.max(0, threshold - basis)
  return { known: true, free: subtotal > 0 && remaining === 0, remaining, progress: threshold > 0 ? Math.min(100, Math.round((basis / threshold) * 100)) : 100, byCode: false }
}
