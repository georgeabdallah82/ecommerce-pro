import type { Prisma } from '@prisma/client'
import { AVERAGE_COST_KEY, receivedByProduct, weightedAverage } from '@/lib/stock-value'

type Tx = Prisma.TransactionClient

// Weighted average cost from a purchase order delivery (docs/erp-stock-value-2026-12.md). Called inside the receipt's
// own transaction (app/api/admin/purchase-orders/[id]) after the stock was added, so the product's cost, its stock and
// the supplier's bill are kept together or not at all.
// - Each product row is locked (FOR UPDATE) before it is read, so two deliveries of the same product at once are
//   averaged one after the other, not both from the same old cost.
// - The database records the change in ProductCostChange (a trigger); app.cost_* tell it this was a delivery.
// - Off when Admin > Finance > Stock value > "Update costs from deliveries" is off.
export async function applyAverageCost(tx: Tx, input: { reference: string; lines: { productId: string; quantity: number; unitCost: number }[] }) {
  const setting = await tx.setting.findUnique({ where: { key: AVERAGE_COST_KEY }, select: { value: true } })
  if (setting?.value === 'false') return []
  const changes: { productId: string; oldCost: number | null; newCost: number | null }[] = []
  const received = [...receivedByProduct(input.lines).entries()].sort(([a], [b]) => a.localeCompare(b))
  for (const [productId, delivery] of received) {
    const rows = await tx.$queryRaw<{ costPrice: number | null }[]>`SELECT "costPrice" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`
    if (!rows.length) continue
    const oldCost = rows[0].costPrice
    const after = await tx.inventoryItem.aggregate({ where: { productId }, _sum: { quantity: true } })
    const onHandBefore = (after._sum.quantity ?? 0) - delivery.quantity
    const newCost = weightedAverage(oldCost, onHandBefore, delivery.quantity, delivery.unitCost)
    if (newCost === oldCost) continue
    await tx.$executeRaw`SELECT set_config('app.cost_source', 'receipt', true), set_config('app.cost_reference', ${input.reference.slice(0, 60)}, true),
      set_config('app.cost_on_hand', ${String(onHandBefore)}, true), set_config('app.cost_received', ${String(delivery.quantity)}, true), set_config('app.cost_unit', ${String(delivery.unitCost)}, true)`
    await tx.product.update({ where: { id: productId }, data: { costPrice: newCost } })
    changes.push({ productId, oldCost, newCost })
  }
  // Anything else this transaction changes is not labelled as this delivery.
  if (changes.length) await tx.$executeRaw`SELECT set_config('app.cost_source', '', true), set_config('app.cost_reference', '', true), set_config('app.cost_on_hand', '', true), set_config('app.cost_received', '', true), set_config('app.cost_unit', '', true)`
  return changes
}
