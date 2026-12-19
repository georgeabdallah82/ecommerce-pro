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
