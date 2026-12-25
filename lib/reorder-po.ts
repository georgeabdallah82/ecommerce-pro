import { randomBytes } from 'node:crypto'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { stockKey } from '@/lib/reorder'

// Purchase orders from Inventory > What to reorder (docs/reorder-purchase-orders-2026-12.md): the quantities chosen
// there become draft purchase orders, one per supplier (the product's Vendor), each item at the last cost paid for it.
// - Last cost: the unit cost on the most recent purchase order that received it; else the product's cost; else 0
//   (the draft says so, to fill in before ordering).
// - Drafts only: nothing is ordered, received or posted until someone opens the purchase order and orders it.

type Actor = { id: string }
export type ReorderPoLine = { productId: string; variantId: string | null; quantity: number }
const MAX_LINES = 500
const MAX_QTY = 1_000_000

// The last unit cost paid for each product or option, from received purchase orders (newest first).
export async function lastCosts(keys: { productId: string; variantId: string | null }[], client: any = db): Promise<Map<string, number>> {
  const ids = [...new Set(keys.map(k => k.productId))]
  if (!ids.length) return new Map()
  const items = await client.purchaseOrderItem.findMany({
    where: { productId: { in: ids }, quantityReceived: { gt: 0 }, unitCost: { gt: 0 } },
    select: { productId: true, variantId: true, unitCost: true, purchaseOrder: { select: { receivedAt: true, createdAt: true } } },
    take: 20_000,
  })
  items.sort((a: any, b: any) => (b.purchaseOrder.receivedAt ?? b.purchaseOrder.createdAt).getTime() - (a.purchaseOrder.receivedAt ?? a.purchaseOrder.createdAt).getTime())
  const out = new Map<string, number>()
  for (const i of items) { const k = stockKey(i.productId, i.variantId); if (!out.has(k)) out.set(k, i.unitCost) }
  return out
}

// Group the chosen lines by supplier and price them (pure; tested).
export function reorderDrafts(lines: ReorderPoLine[], products: Map<string, { vendor: string | null; costPrice: number | null }>, last: Map<string, number>) {
  const groups = new Map<string, { supplier: string | null; items: { productId: string; variantId: string | null; quantityOrdered: number; unitCost: number; totalCost: number; costFrom: 'last' | 'product' | 'none' }[] }>()
  for (const l of lines) {
    const p = products.get(l.productId)
    if (!p) continue
    const supplier = String(p.vendor ?? '').trim() || null
    const key = (supplier ?? '').toLowerCase()
    const lastCost = last.get(stockKey(l.productId, l.variantId))
    const unitCost = lastCost ?? p.costPrice ?? 0
    const g = groups.get(key) ?? { supplier, items: [] }
    g.items.push({ productId: l.productId, variantId: l.variantId, quantityOrdered: l.quantity, unitCost, totalCost: unitCost * l.quantity, costFrom: lastCost !== undefined ? 'last' : p.costPrice ? 'product' : 'none' })
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => (a.supplier === null ? 1 : 0) - (b.supplier === null ? 1 : 0) || String(a.supplier).localeCompare(String(b.supplier)))
}

function cleanLines(input: unknown): ReorderPoLine[] {
  if (!Array.isArray(input) || !input.length) throw userError('Choose at least one product to buy.', 400)
  if (input.length > MAX_LINES) throw userError(`At most ${MAX_LINES} products at once.`, 400)
  const merged = new Map<string, ReorderPoLine>()
  for (const raw of input as Record<string, unknown>[]) {
    const productId = String(raw?.productId ?? '').slice(0, 40)
    const variantId = raw?.variantId ? String(raw.variantId).slice(0, 40) : null
    const quantity = Number(raw?.quantity)
    if (!productId || !Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY) throw userError('Each quantity must be a whole number.', 400)
    if (!quantity) continue
    const k = stockKey(productId, variantId)
    const prev = merged.get(k)
    merged.set(k, { productId, variantId, quantity: (prev?.quantity ?? 0) + quantity })
  }
  if (!merged.size) throw userError('Choose at least one product to buy.', 400)
  return [...merged.values()]
}

// Create the drafts. supplier: only that supplier's lines (the "Draft purchase order" button on one supplier).
export async function createReorderDrafts(actor: Actor, input: { lines?: unknown; supplier?: unknown }) {
  const lines = cleanLines(input.lines)
  const [products, variants] = await Promise.all([
    db.product.findMany({ where: { id: { in: [...new Set(lines.map(l => l.productId))] } }, select: { id: true, vendor: true, costPrice: true } }),
    db.productVariant.findMany({ where: { id: { in: lines.map(l => l.variantId).filter((v): v is string => !!v) } }, select: { id: true, productId: true } }),
  ])
  // Every option must belong to its product, and every product must exist.
  for (const l of lines) {
    if (!products.some(p => p.id === l.productId)) throw userError('A product on the list no longer exists. Reload the page.', 400)
    if (l.variantId && !variants.some(v => v.id === l.variantId && v.productId === l.productId)) throw userError('A product option on the list no longer exists. Reload the page.', 400)
  }
  const productMap = new Map(products.map(p => [p.id, { vendor: p.vendor, costPrice: p.costPrice }]))
  let groups = reorderDrafts(lines, productMap, await lastCosts(lines))
  if (input.supplier !== undefined) {
    const want = String(input.supplier ?? '').trim().toLowerCase()
    groups = groups.filter(g => (g.supplier ?? '').toLowerCase() === want)
    if (!groups.length) throw userError('Nothing to buy from that supplier.', 400)
  }
  const currency = await getStoreCurrency()
  const created = await db.$transaction(async tx => {
    const out = []
    for (const g of groups) {
      const totalCost = g.items.reduce((s, i) => s + i.totalCost, 0)
      const missing = g.items.filter(i => i.costFrom === 'none').length
      const number = `PO-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`
      const po = await tx.purchaseOrder.create({ data: {
        number, supplierName: g.supplier, currency, totalCost, status: 'DRAFT',
        notes: `From What to reorder.${missing ? ` ${missing} item${missing === 1 ? ' has' : 's have'} no cost yet: add it before ordering.` : ''}`,
        items: { create: g.items.map(({ costFrom: _c, ...i }) => ({ ...i, quantityReceived: 0 })) },
      } })
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'purchase_order.created', entity: 'PurchaseOrder', entityId: po.id, metadataJson: JSON.stringify({ number, totalCost, from: 'reorder', supplier: g.supplier, items: g.items.length }) } })
      out.push({ id: po.id, number, supplier: g.supplier, items: g.items.length, totalCost, missingCosts: missing })
    }
    return out
  })
  return created
}
