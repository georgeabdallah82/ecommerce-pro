import { listShippingRates } from '@/lib/pricing'
import { firstDeliveryArea, freeDeliveryFrom, type ShippingQuote } from '@/lib/free-delivery-shared'

// The free-delivery amount for the store's default area, worked out on the server so the top bar's first paint shows
// what checkout charges (lib/pricing.ts listShippingRates: the matching zone's rate, else Settings > Checkout). The top
// bar used to render the theme's own text ("over $50") until the browser fetched the real amount, and kept it when that
// fetch failed (components/store-nav-fixed.tsx, lib/topbar-amount.ts). The browser still refines it for the shopper's
// own area. '' when delivery is never free or the amount can't be read.
export async function defaultFreeDeliveryLabel(theme: any, country: string): Promise<string> {
  try {
    const rates: ShippingQuote[] = await listShippingRates(country || 'Lebanon', firstDeliveryArea(theme) || null)
    const rate = rates.length ? rates.reduce((a, b) => (Number(b.price) < Number(a.price) ? b : a)) : null
    const cents = freeDeliveryFrom(rate)
    if (cents === null || cents <= 0) return ''
    return formatWholeAmount(cents / 100, String(theme?.currency || 'USD'))
  } catch {
    return ''
  }
}

export function formatWholeAmount(amount: number, currency: string) {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount) } catch { return `${amount} ${currency}` }
}
