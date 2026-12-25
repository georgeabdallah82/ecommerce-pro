// Customer price lists (docs/price-lists-2026-12.md), the arithmetic. No database here.

export type ListForPricing = { id: string; name: string; discountBps: number; items: Map<string, number> }
export const itemKey = (productId: string, variantKey: string) => `${productId}:${variantKey}`

// A product's price for a customer on this list: a price set for the exact option, else for the whole product, else the
// list's percentage off the product's own price (rounded to the cent), else the product's own price.
export function listPrice(list: ListForPricing | null, p: { productId: string; variantId: string | null; ownPrice: number }): { price: number; fromList: boolean } {
  if (!list) return { price: p.ownPrice, fromList: false }
  const exact = p.variantId ? list.items.get(itemKey(p.productId, p.variantId)) : undefined
  if (exact !== undefined) return { price: exact, fromList: true }
  const whole = list.items.get(itemKey(p.productId, ''))
  if (whole !== undefined) return { price: whole, fromList: true }
  if (list.discountBps > 0) return { price: Math.round(p.ownPrice * (10000 - list.discountBps) / 10000), fromList: true }
  return { price: p.ownPrice, fromList: false }
}
