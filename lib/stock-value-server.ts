import { db } from '@/lib/prisma'
import { AVERAGE_COST_KEY, valueStock, type SalesStat } from '@/lib/stock-value'

// The numbers for Admin > Finance > Stock value (docs/erp-stock-value-2026-12.md): stock on hand, each product's cost
// and price, when it last sold (cancelled and refunded orders don't count) and how much sold in 90 days.
export async function loadStockValue(now = new Date()) {
  const since = new Date(now.getTime() - 90 * 86_400_000)
  const [items, products, sales, locations, setting] = await Promise.all([
    db.inventoryItem.findMany({ select: { productId: true, locationId: true, quantity: true } }),
    db.product.findMany({ where: { status: { not: 'ARCHIVED' } }, select: { id: true, name: true, sku: true, costPrice: true, basePrice: true, status: true, createdAt: true } }),
    db.$queryRaw<{ productId: string; lastSoldAt: Date | null; sold90: number }[]>`
      SELECT oi."productId", max(o."createdAt") AS "lastSoldAt",
             coalesce(sum(CASE WHEN o."createdAt" >= ${since} THEN oi."quantity" ELSE 0 END), 0)::int AS "sold90"
      FROM "OrderItem" oi JOIN "Order" o ON o."id" = oi."orderId"
      WHERE o."status" NOT IN ('CANCELLED', 'REFUNDED')
      GROUP BY oi."productId"`,
    db.storeLocation.findMany({ select: { id: true, name: true } }),
    db.setting.findUnique({ where: { key: AVERAGE_COST_KEY }, select: { value: true } }),
  ])
  const stats = new Map<string, SalesStat>(sales.map(s => [s.productId, { lastSoldAt: s.lastSoldAt, sold90: Number(s.sold90) || 0 }]))
  const result = valueStock(items, products, stats, now.getTime())
  const names = new Map(locations.map(l => [l.id, l.name]))
  const byLocation = [...result.byLocation.entries()].map(([id, v]) => ({ id, name: id ? names.get(id) || 'Location' : 'No location', ...v })).sort((a, b) => b.value - a.value)
  return { ...result, byLocation, averageCost: setting?.value !== 'false' }
}

export async function recentCostChanges(productId?: string, take = 200) {
  const rows = await db.productCostChange.findMany({ where: productId ? { productId } : {}, orderBy: { createdAt: 'desc' }, take })
  const ids = [...new Set(rows.map(r => r.productId))]
  const products = ids.length ? await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true } }) : []
  const byId = new Map(products.map(p => [p.id, p]))
  return rows.map(r => ({ ...r, productName: byId.get(r.productId)?.name || '(deleted product)', sku: byId.get(r.productId)?.sku || '' }))
}
