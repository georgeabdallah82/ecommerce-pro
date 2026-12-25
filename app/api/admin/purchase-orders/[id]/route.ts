import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { dispatchInventoryUpdated } from '@/lib/webhooks'
import { userError } from '@/lib/user-error'
import { routeError } from '@/lib/api-error'
import { billForReceipt } from '@/lib/payables-server'
import { applyAverageCost } from '@/lib/stock-cost'
import { approvalGate } from '@/lib/approvals'
import type { ReceiptLine } from '@/lib/payables'
import { vatFor } from '@/lib/receivables'

const PO_RECEIVE_CONFLICT_MESSAGE = 'This purchase order was just updated — please retry.'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('purchaseOrders.manage')
    const { id } = await params
    const b = await req.json()
    const po = await db.purchaseOrder.findUnique({ where: { id }, include: { items: true, location: true } })
    if (!po) return json({ error: 'Purchase order not found' }, { status: 404 })
    const nextStatus = String(b.status || po.status)
    const valid = ['DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED']
    if (!valid.includes(nextStatus)) return json({ error: 'Invalid purchase order status' }, { status: 400 })
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') return json({ error: `Purchase order is already ${po.status.toLowerCase()}` }, { status: 409 })
    if (nextStatus === 'RECEIVED' && !po.location) return json({ error: 'A receiving location is required before receiving a purchase order' }, { status: 400 })

    // The supplier's VAT rate can be set or corrected while the order is open; it applies to what arrives from now on
    // (docs/purchase-vat-2026-12.md). Bills already made keep theirs.
    const vatBps = b.vatPercent === undefined ? po.vatBps : vatFor(0, b.vatPercent).vatBps
    const suppliedReceived = new Map<string, number>()
    // A lot code and expiry date for what arrives now (docs/erp-stock-control-2026-12.md): recorded as a batch with it.
    const suppliedLots = new Map<string, { lot: string; expiresOn: string | null }>()
    if (Array.isArray(b.items)) for (const x of b.items) {
      suppliedReceived.set(String(x.id), Math.max(0, Math.trunc(Number(x.received) || 0)))
      const lot = String(x.lot ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
      const expiresOn = String(x.expiresOn ?? '').trim()
      if (expiresOn && !(/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) && new Date(`${expiresOn}T00:00:00Z`).toISOString().slice(0, 10) === expiresOn)) return json({ error: 'An expiry date is not a date.' }, { status: 400 })
      if (expiresOn && !lot) return json({ error: 'Enter the lot code with its expiry date.' }, { status: 400 })
      if (lot) suppliedLots.set(String(x.id), { lot, expiresOn: expiresOn || null })
    }
    // Marking a PO RECEIVED means every item is fully received, even if the client only sent
    // partial/no per-item counts - otherwise the PO would be closed out without crediting the
    // stock for the items it forgot to list.
    const receivedItems = nextStatus === 'RECEIVED'
      ? po.items.map(item => ({ id: item.id, received: suppliedReceived.get(item.id) ?? item.quantityOrdered }))
      : po.items.filter(item => suppliedReceived.has(item.id)).map(item => ({ id: item.id, received: suppliedReceived.get(item.id)! }))
    // A PO with no receiving location silently skipped the inventoryItem credit below (it's
    // gated on `if (po.location)`) while still marking items as received - stock would never
    // actually land anywhere, but the PO would show progress as if it had. Require a location
    // for any receiving action, not just the "mark fully received" one.
    if (receivedItems.length && !po.location) return json({ error: 'A receiving location is required before receiving items' }, { status: 400 })
    const receivedInventoryIds = new Set<string>()
    // Names for the supplier's bill lines (lib/payables-server.ts billForReceipt).
    const [products, variants] = receivedItems.length ? await Promise.all([
      db.product.findMany({ where: { id: { in: po.items.map(i => i.productId) } }, select: { id: true, name: true } }),
      db.productVariant.findMany({ where: { id: { in: po.items.map(i => i.variantId).filter((v): v is string => !!v) } }, select: { id: true, name: true } }),
    ]) : [[], []]
    const nameOf = (productId: string, variantId: string | null) => {
      const product = products.find(p => p.id === productId)?.name || 'Item'
      const variant = variantId ? variants.find(v => v.id === variantId)?.name : null
      return (variant && variant !== 'Default' ? `${product} - ${variant}` : product).slice(0, 200)
    }
    const arrived: ReceiptLine[] = []
    let batches = 0
    const updated = await db.$transaction(async tx => {
      // Confirming a large purchase order needs a manager's approval first (lib/approvals.ts; the database checks it too).
      if (po.status === 'DRAFT' && !['DRAFT', 'CANCELLED'].includes(nextStatus)) await approvalGate(tx, actor, { kind: 'purchase_order', entityId: po.id, amount: po.totalCost, summary: `Confirm purchase order ${po.number} for ${(po.totalCost / 100).toFixed(2)} ${po.currency}${po.supplierName ? ` from ${po.supplierName}` : ''}` })
      if (receivedItems.length) {
        for (const received of receivedItems) {
          const item = po.items.find(i => i.id === received.id)
          if (!item) continue
          const nextReceived = Math.min(item.quantityOrdered, received.received)
          const increment = Math.max(0, nextReceived - item.quantityReceived)
          if (!increment) continue
          arrived.push({ productId: item.productId, variantId: item.variantId, description: nameOf(item.productId, item.variantId), quantity: increment, unitCost: item.unitCost })
          // item.quantityReceived was read from `po` before this transaction started, so a
          // concurrent PATCH on the same PO (a double-submit, or two staff receiving the same
          // shipment) could compute the same increment from the same stale value and both apply
          // it, double-crediting inventory for a single physical receipt. Binding the write to
          // the exact quantityReceived just read (mirroring the admin inventory PATCH's own
          // updateMany guard) makes the second concurrent request fail instead of re-applying it.
          const guarded = await tx.purchaseOrderItem.updateMany({ where: { id: item.id, quantityReceived: item.quantityReceived }, data: { quantityReceived: nextReceived } })
          if (guarded.count !== 1) throw userError(PO_RECEIVE_CONFLICT_MESSAGE, 409)
          if (po.location) {
            const inventory = await tx.inventoryItem.findFirst({ where: { productId: item.productId, variantId: item.variantId, locationId: po.locationId } })
            let inventoryId: string
            if (inventory) {
              await tx.inventoryItem.update({ where: { id: inventory.id }, data: { quantity: { increment } } })
              await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, type: 'RECEIPT', quantity: increment, reason: `Received ${po.number}`, referenceId: po.id } })
              inventoryId = inventory.id
            } else {
              const created = await tx.inventoryItem.create({ data: { productId: item.productId, variantId: item.variantId, quantity: increment, reserved: 0, lowStockThreshold: 5, locationId: po.locationId } })
              await tx.inventoryMovement.create({ data: { inventoryId: created.id, type: 'RECEIPT', quantity: increment, reason: `Received ${po.number}`, referenceId: po.id } })
              inventoryId = created.id
            }
            receivedInventoryIds.add(inventoryId)
            const lot = suppliedLots.get(item.id)
            if (lot) {
              await tx.stockBatch.create({ data: { inventoryId, productId: item.productId, variantId: item.variantId, locationId: po.locationId, lot: lot.lot, expiresOn: lot.expiresOn ? new Date(`${lot.expiresOn}T00:00:00Z`) : null, receivedQty: increment, receivedOn: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`), note: `Received ${po.number}`, createdById: actor.id } })
              batches++
            }
          }
        }
      }
      // What arrived is now owed to the supplier: their bill, in this same transaction.
      if (arrived.length) await billForReceipt(tx, { actorId: actor.id, purchaseOrder: { ...po, vatBps }, lines: arrived })
      // ...and the products' cost moves to the weighted average of what was on hand and what arrived (lib/stock-cost.ts).
      if (arrived.length) await applyAverageCost(tx, { reference: po.number, lines: arrived })
      const finalItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } })
      const allReceived = finalItems.length > 0 && finalItems.every(i => i.quantityReceived >= i.quantityOrdered)
      const anyReceived = finalItems.some(i => i.quantityReceived > 0)
      const effectiveStatus = nextStatus === 'RECEIVED' || allReceived ? 'RECEIVED' : nextStatus === 'ORDERED' && anyReceived ? 'PARTIALLY_RECEIVED' : nextStatus
      return tx.purchaseOrder.update({ where: { id }, data: { status: effectiveStatus as any, orderedAt: effectiveStatus !== 'DRAFT' && effectiveStatus !== 'CANCELLED' ? (po.orderedAt || new Date()) : po.orderedAt, receivedAt: effectiveStatus === 'RECEIVED' ? new Date() : po.receivedAt, vatBps }, include: { items: true, location: true } })
    })
    await audit(actor.id, 'purchase_order.updated', 'PurchaseOrder', id, { from: po.status, to: updated.status, receivedItems: receivedItems.length, batches, ...(vatBps !== po.vatBps ? { vatBps: { from: po.vatBps, to: vatBps } } : {}) })
    dispatchInventoryUpdated(receivedInventoryIds)
    return json({ purchaseOrder: updated })
  } catch (e) {
    return routeError(e, 'Unable to update purchase order', 400)
  }
}
