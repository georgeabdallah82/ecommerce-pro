// How much the POS may sell of a product (docs/till-2026-12.md), computed exactly as reserveStock (lib/inventory.ts)
// takes stock: an option with stock rows of its own sells from them; an option without, and a product without
// options, sells from the product's shared rows. Two options that both draw from the shared rows share ONE pool, so
// their stock must never be added together (the round-1 till did, and showed twice the real count on the tile).
// With a shop location (lib/shop-stock.ts), whether an option has rows of its own is decided on all its rows, and
// only the shop location's rows are counted. No database here.

type Row = { variantId: string | null; quantity: number; reserved: number; locationId?: string | null }
export type StockInput = { id: string; trackInventory: boolean; continueSellingWhenOutOfStock: boolean; inventory: Row[]; variants: { id: string }[] }
export type StockView = {
  unlimited: boolean
  // Available units per pool. Pool keys are unique across products: `<productId>:shared` or `<productId>:v:<variantId>`.
  pools: Record<string, number>
  productPool: string | null
  variantPools: Record<string, string>
  // What the product's tile shows: every pool it can sell from, each counted once. null when not tracked.
  total: number | null
}

const available = (r: Row) => Math.max(0, r.quantity - r.reserved)

export function stockView(p: StockInput, shopLocationId: string | null = null): StockView {
  const shared = `${p.id}:shared`
  if (!p.trackInventory || p.continueSellingWhenOutOfStock) return { unlimited: true, pools: {}, productPool: null, variantPools: {}, total: null }
  const pools: Record<string, number> = {}
  const variantPools: Record<string, string> = {}
  // The rows the shop may count: all of them unless a shop location is set.
  const atShop = (rows: Row[]) => shopLocationId ? rows.filter(r => (r.locationId ?? null) === shopLocationId) : rows
  const sharedRows = p.inventory.filter(r => !r.variantId)
  const sharedAvailable = atShop(sharedRows).reduce((sum, r) => sum + available(r), 0)
  if (!p.variants.length) {
    pools[shared] = sharedAvailable
    return { unlimited: false, pools, productPool: shared, variantPools, total: sharedAvailable }
  }
  for (const v of p.variants) {
    const own = p.inventory.filter(r => r.variantId === v.id)
    if (own.length) { const key = `${p.id}:v:${v.id}`; pools[key] = atShop(own).reduce((sum, r) => sum + available(r), 0); variantPools[v.id] = key }
    else { pools[shared] = sharedAvailable; variantPools[v.id] = shared }
  }
  const total = Object.values(pools).reduce((sum, n) => sum + n, 0)
  return { unlimited: false, pools, productPool: null, variantPools, total }
}

// Units the cart asks of each pool. A line whose pool is unknown (not tracked) asks nothing.
export function demandByPool(lines: { pool: string | null; quantity: number }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of lines) if (l.pool) out[l.pool] = (out[l.pool] ?? 0) + l.quantity
  return out
}
