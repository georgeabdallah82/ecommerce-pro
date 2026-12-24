// Stock value and true cost, the arithmetic (docs/erp-stock-value-2026-12.md). No database here.
//
// - Weighted average cost: stock that arrives at a new price moves the product's cost to the average of what is on
//   hand and what arrived, weighted by units. That cost is what every sale then records (OrderItem.unitCost), so
//   profit follows what the stock really cost.
// - Stock value: units on hand x cost, per location and in all; at the selling price too, and what is missing a cost.
// - Slow stock: how long since each product last sold, and the money tied up in it.

export const AVERAGE_COST_KEY = 'inventory.averageCost'

// The new cost after `received` units arrive at `unitCost`, with `onHand` units already in stock at `oldCost`.
// Stock already at or below zero, or no cost yet, takes the delivery's cost. A delivery at cost 0 changes nothing:
// it nearly always means the purchase order had no cost typed in, not free goods.
export function weightedAverage(oldCost: number | null, onHand: number, received: number, unitCost: number) {
  if (!(received > 0) || !(unitCost > 0)) return oldCost
  if (oldCost === null || oldCost < 0 || onHand <= 0) return Math.round(unitCost)
  return Math.round((onHand * oldCost + received * unitCost) / (onHand + received))
}

// Units that arrived for each product in one receipt, with their weighted unit cost (two lines of the same product
// at different costs count as one delivery at their average).
export function receivedByProduct(lines: { productId: string; quantity: number; unitCost: number }[]) {
  const out = new Map<string, { quantity: number; unitCost: number }>()
  for (const l of lines) {
    if (!(l.quantity > 0) || !(l.unitCost > 0)) continue
    const cur = out.get(l.productId) || { quantity: 0, unitCost: 0 }
    const quantity = cur.quantity + l.quantity
    out.set(l.productId, { quantity, unitCost: Math.round((cur.quantity * cur.unitCost + l.quantity * l.unitCost) / quantity) })
  }
  return out
}

export type StockItem = { productId: string; locationId: string | null; quantity: number }
export type StockProduct = { id: string; name: string; sku: string; costPrice: number | null; basePrice: number; status: string; createdAt: Date | string }
export type SalesStat = { lastSoldAt: Date | string | null; sold90: number }
export type ProductValue = {
  id: string; name: string; sku: string; status: string; onHand: number; cost: number | null; price: number
  value: number; retail: number; daysSinceSale: number | null; ageDays: number; sold90: number; coverDays: number | null; band: SlowBand
}
export type SlowBand = 'selling' | 'slow30' | 'slow90' | 'dead180' | 'never' | 'new'
export const BAND_LABELS: Record<SlowBand, string> = {
  selling: 'Sold in the last 30 days', slow30: 'No sale in 30-89 days', slow90: 'No sale in 90-179 days', dead180: 'No sale in 180+ days', never: 'Never sold', new: 'New (under 30 days)',
}

const DAY = 86_400_000
const days = (from: Date | string, to: number) => Math.max(0, Math.floor((to - new Date(from).getTime()) / DAY))

export function band(daysSinceSale: number | null, ageDays: number): SlowBand {
  if (daysSinceSale === null) return ageDays < 30 ? 'new' : 'never'
  return daysSinceSale < 30 ? 'selling' : daysSinceSale < 90 ? 'slow30' : daysSinceSale < 180 ? 'slow90' : 'dead180'
}

// Every product with stock (and every product with none, when asked), valued. Negative stock counts as 0 units of
// value: it is a counting problem to fix, not money the shop holds.
export function valueStock(items: StockItem[], products: StockProduct[], sales: Map<string, SalesStat>, now = Date.now(), opts: { includeEmpty?: boolean } = {}) {
  const onHand = new Map<string, number>()
  const byLocation = new Map<string, { units: number; value: number; retail: number; missingCost: number }>()
  const product = new Map(products.map(p => [p.id, p]))
  for (const i of items) {
    const p = product.get(i.productId)
    if (!p) continue
    onHand.set(i.productId, (onHand.get(i.productId) || 0) + i.quantity)
    const units = Math.max(0, i.quantity)
    const key = i.locationId || ''
    const loc = byLocation.get(key) || { units: 0, value: 0, retail: 0, missingCost: 0 }
    loc.units += units
    loc.retail += units * p.basePrice
    if (p.costPrice === null) loc.missingCost += units
    else loc.value += units * p.costPrice
    byLocation.set(key, loc)
  }
  const rows: ProductValue[] = []
  for (const p of products) {
    const qty = onHand.get(p.id) || 0
    if (!opts.includeEmpty && qty <= 0) continue
    const units = Math.max(0, qty)
    const stat = sales.get(p.id)
    const daysSinceSale = stat?.lastSoldAt ? days(stat.lastSoldAt, now) : null
    const ageDays = days(p.createdAt, now)
    const sold90 = stat?.sold90 || 0
    rows.push({
      id: p.id, name: p.name, sku: p.sku, status: p.status, onHand: qty, cost: p.costPrice, price: p.basePrice,
      value: p.costPrice === null ? 0 : units * p.costPrice, retail: units * p.basePrice,
      daysSinceSale, ageDays, sold90, coverDays: sold90 > 0 ? Math.round(units / (sold90 / 90)) : null, band: band(daysSinceSale, ageDays),
    })
  }
  rows.sort((a, b) => b.value - a.value || b.retail - a.retail || a.name.localeCompare(b.name))
  const totals = rows.reduce((t, r) => ({
    units: t.units + Math.max(0, r.onHand), value: t.value + r.value, retail: t.retail + r.retail,
    missingCostProducts: t.missingCostProducts + (r.cost === null && r.onHand > 0 ? 1 : 0), negativeProducts: t.negativeProducts,
  }), { units: 0, value: 0, retail: 0, missingCostProducts: 0, negativeProducts: 0 })
  // Counted from the stock itself: products below zero are not in `rows` unless includeEmpty asks for them.
  for (const [id, qty] of onHand) if (qty < 0 && product.has(id)) totals.negativeProducts++
  const bands = {} as Record<SlowBand, { products: number; value: number }>
  for (const b of Object.keys(BAND_LABELS) as SlowBand[]) bands[b] = { products: 0, value: 0 }
  for (const r of rows) if (r.onHand > 0) { bands[r.band].products++; bands[r.band].value += r.value }
  return { rows, totals, byLocation, bands }
}
