// Shop and collection filters: brand, price range, in stock, on sale. One set of rules for /shop (filtered
// on the server, from the URL) and /collections/[slug] (filtered in the browser), so a product counts as
// "on sale" or "in stock" the same way on both, and the same way its card shows it.

export type ListingFilterRow = {
  brand?: string | null
  basePrice?: number | null
  compareAtPrice?: number | null
  variants?: Array<{ price?: number | null; compareAtPrice?: number | null }> | null
  soldOut?: boolean | null
}

export type ListingFilterValue = { brand?: string; min?: string; max?: string; stock?: string; deal?: string }

// Price ranges in the store's main unit (the shop's ?min= and ?max=). 0 as max means "and up".
export const PRICE_RANGES: Array<{ min: number; max: number }> = [
  { min: 0, max: 10 },
  { min: 10, max: 25 },
  { min: 25, max: 50 },
  { min: 50, max: 0 },
]

export const brandKey = (brand: string | null | undefined) => String(brand || '').trim().toLowerCase()

// On sale: a "was" price above the price, on the product (what its card shows as -NN%) or on one of its options.
export function isOnSale(p: ListingFilterRow) {
  const base = Number(p.basePrice || 0)
  if (Number(p.compareAtPrice || 0) > base && base > 0) return true
  return (p.variants || []).some(v => {
    const price = v.price == null ? base : Number(v.price)
    return Number(v.compareAtPrice || 0) > price && price > 0
  })
}

// The brands present, most products first, written as the first product spelled them.
export function brandFacets(rows: ListingFilterRow[]) {
  const seen = new Map<string, { name: string; count: number }>()
  for (const r of rows) {
    const key = brandKey(r.brand)
    if (!key) continue
    const hit = seen.get(key)
    if (hit) hit.count++
    else seen.set(key, { name: String(r.brand).trim(), count: 1 })
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

// Price is checked by the caller where the price rule differs (the shop compares the lowest option price).
export function matchesListingFilters(p: ListingFilterRow, f: ListingFilterValue) {
  if (f.brand && brandKey(p.brand) !== brandKey(f.brand)) return false
  if (f.stock === 'in' && p.soldOut) return false
  if (f.deal === '1' && !isOnSale(p)) return false
  return true
}

export function inPriceRange(cents: number, f: ListingFilterValue) {
  const min = Number(f.min), max = Number(f.max)
  if (Number.isFinite(min) && min > 0 && cents < Math.trunc(min * 100)) return false
  if (Number.isFinite(max) && max > 0 && cents > Math.trunc(max * 100)) return false
  return true
}

// The price a product sells from: its cheapest option, else its own price (the rule /shop sorts by).
export function listingPriceCents(p: ListingFilterRow) {
  const base = Number(p.basePrice || 0)
  const variants = p.variants || []
  return variants.length ? Math.min(...variants.map(v => v.price == null ? base : Number(v.price))) : base
}
