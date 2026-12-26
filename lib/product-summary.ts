import { db } from '@/lib/prisma'

// The four numbers above Admin > Products (active products only).
export type ProductSummary = { active: number; runningLow: number; soldOut: number; noPhoto: number }

export async function productSummary(): Promise<ProductSummary> {
  // Stock is the product's own rows when it has them, else its variants' rows (as the list counts it).
  const [active, stock, noPhoto] = await Promise.all([
    db.product.count({ where: { status: 'ACTIVE' } }),
    db.$queryRaw<{ low: number; out: number }[]>`
      WITH per AS (
        SELECT p.id,
               COALESCE(SUM(i.quantity - i.reserved), 0) AS available,
               BOOL_OR(i.quantity - i.reserved <= i."lowStockThreshold") AS any_low
        FROM "Product" p
        LEFT JOIN "InventoryItem" i ON i."productId" = p.id
        WHERE p.status = 'ACTIVE' AND p."trackInventory"
        GROUP BY p.id
      )
      SELECT COUNT(*) FILTER (WHERE available > 0 AND any_low)::int AS low,
             COUNT(*) FILTER (WHERE available <= 0)::int AS out
      FROM per
    `,
    db.product.count({ where: { status: 'ACTIVE', images: { none: {} } } }),
  ])
  return { active, runningLow: Number(stock[0]?.low || 0), soldOut: Number(stock[0]?.out || 0), noPhoto }
}
