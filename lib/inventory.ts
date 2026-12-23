import { InventoryMovementType } from '@prisma/client'
import { userError } from '@/lib/user-error'
import { hasRealDatabase } from '@/lib/prisma'
import { getShopLocationId, sellingRows, type StockChannel } from '@/lib/shop-stock'

type ReservationMovement = {
  inventoryId: string
  quantity: number
}

type InventoryMovementRow = {
  inventoryId: string
  quantity: number
}

type InventoryAllocationRow = {
  id: string
  productId: string
  variantId: string | null
}

export function availableQuantity(row: { quantity: number; reserved: number }) {
  return Math.max(0, row.quantity - row.reserved)
}

// A product that sells without stock: not tracked, "continue selling when out of stock", or a pre-order. A pre-order
// sells at zero stock by definition (checkout lets it through), so its reservations must never be refused for lack of
// stock, whatever the continue-selling switch says (an edit or an import can leave it off).
export function sellsWithoutStock(product: { trackInventory?: boolean | null; continueSellingWhenOutOfStock?: boolean | null; preorder?: boolean | null }) {
  return product.trackInventory === false || !!product.continueSellingWhenOutOfStock || !!product.preorder
}

// Sets a row's shelf count to n, never below what is reserved on it, as one atomic statement against the row as it is
// now. Product edits and imports used max(reserved read earlier, n): a checkout reserving units in between could leave
// more reserved than on the shelf. Returns the count written (n, or the reserved amount if that is higher).
export async function setShelfQuantity(tx: any, inventoryId: string, n: number): Promise<number | null> {
  const target = Math.max(0, Math.trunc(Number(n) || 0))
  if (hasRealDatabase() && typeof tx.$queryRaw === 'function') {
    const rows = await tx.$queryRaw`UPDATE "InventoryItem" SET "quantity" = GREATEST("reserved", ${target}) WHERE "id" = ${inventoryId} RETURNING "quantity"`
    return rows?.[0] ? Number(rows[0].quantity) : null
  }
  const row = await tx.inventoryItem.findUnique({ where: { id: inventoryId } })
  if (!row) return null
  const quantity = Math.max(row.reserved, target)
  await tx.inventoryItem.update({ where: { id: inventoryId }, data: { quantity } })
  return quantity
}

// The one place stock is taken from a row's free units, as a single atomic statement: the check ("are n units free
// now?") and the write happen together on the row as it is at that moment, under the row's lock. A guard computed
// from a value read earlier (row.quantity - n) lets a concurrent change slip between the read and the write: a stock
// count lowered by staff, or another reservation, and the store sells units it no longer has.
// column 'reserved': reserve n free units (checkout). column 'quantity': remove n free units (a transfer out).
export async function takeFreeUnits(tx: any, inventoryId: string, n: number, column: 'reserved' | 'quantity'): Promise<boolean> {
  if (!Number.isInteger(n) || n <= 0) return false
  if (hasRealDatabase() && typeof tx.$executeRaw === 'function') {
    const changed = column === 'reserved'
      ? await tx.$executeRaw`UPDATE "InventoryItem" SET "reserved" = "reserved" + ${n} WHERE "id" = ${inventoryId} AND "quantity" - "reserved" >= ${n}`
      : await tx.$executeRaw`UPDATE "InventoryItem" SET "quantity" = "quantity" - ${n} WHERE "id" = ${inventoryId} AND "quantity" - "reserved" >= ${n}`
    return Number(changed) === 1
  }
  // The in-memory development store (no database): read and write the row as one step.
  const row = await tx.inventoryItem.findUnique({ where: { id: inventoryId } })
  if (!row || row.quantity - row.reserved < n) return false
  const write = await tx.inventoryItem.updateMany({
    where: { id: inventoryId, quantity: row.quantity, reserved: row.reserved },
    data: column === 'reserved' ? { reserved: { increment: n } } : { quantity: { decrement: n } },
  })
  return write.count === 1
}

// Used to pick which StoreLocation a Fulfillment should be recorded against, from the set of
// InventoryItem rows a shipment's stock actually came out of. Ties (equally-common locations)
// keep whichever was seen first, matching reserveStock's own largest-available-first ordering.
export function pickMajorityLocation(rows: Array<{ locationId: string | null }>): string | null {
  const counts = new Map<string, number>()
  for (const row of rows) if (row.locationId) counts.set(row.locationId, (counts.get(row.locationId) ?? 0) + 1)
  let best: string | null = null
  for (const [locationId, count] of counts) if (!best || count > (counts.get(best) ?? 0)) best = locationId
  return best
}

// channel: 'online' (the website and staff-made orders, the default) or 'shop' (the POS). With a shop location set
// (lib/shop-stock.ts), each takes only from its own rows.
export async function reserveStock(tx: any, product: any, variantId: string | null | undefined, quantity: number, referenceId: string, channel: StockChannel = 'online') {
  if (quantity <= 0) throw userError('Quantity must be greater than zero')
  if (sellsWithoutStock(product)) return []

  const staleRows = sellingRows(product.inventory, variantId, channel, await getShopLocationId(tx))
  // The rows as they are now, inside this transaction: the product was read before it started.
  const unsortedRows = staleRows.length ? await tx.inventoryItem.findMany({ where: { id: { in: staleRows.map((x: any) => x.id) } } }) : []
  // Reserving from whatever order the DB happens to return would silently split one order's
  // stock across multiple physical locations even when a single warehouse could cover the
  // whole line item. Trying the location with the most available stock first means an order
  // only ever splits across locations when it genuinely has to (no single location has enough).
  const rows = [...unsortedRows].sort((a: any, b: any) => availableQuantity(b) - availableQuantity(a))

  let remaining = quantity
  const reservations: Array<{ inventoryId: string; quantity: number; locationId: string | null }> = []
  for (const row of rows) {
    if (remaining <= 0) break
    const canReserve = Math.min(remaining, availableQuantity(row))
    if (canReserve <= 0) continue

    if (!(await takeFreeUnits(tx, row.id, canReserve, 'reserved'))) continue

    await tx.inventoryMovement.create({
      data: {
        inventoryId: row.id,
        type: InventoryMovementType.SALE_RESERVATION,
        quantity: canReserve,
        reason: 'Checkout reservation',
        referenceId,
      },
    })
    reservations.push({ inventoryId: row.id, quantity: canReserve, locationId: row.locationId ?? null })
    remaining -= canReserve
  }

  if (remaining > 0) {
    // Hand back what this call already took from other rows before failing: the database
    // client doesn't roll these writes back on its own (see undoReservations).
    await undoReservations(tx, reservations, referenceId, 'Checkout reservation undone (not enough stock)')
    throw userError(`Not enough stock for ${product.name}`)
  }
  return reservations
}

// Releases reservations made earlier in the same request when a later step of it fails. Every
// `$transaction` is all or nothing (lib/prisma.ts), so a failed transaction undoes these writes by itself;
// this still matters when a caller catches the error and goes on inside the same transaction.
export async function undoReservations(tx: any, reservations: Array<{ inventoryId: string; quantity: number }>, referenceId: string, reason: string) {
  for (const r of reservations) {
    const updated = await tx.inventoryItem.updateMany({ where: { id: r.inventoryId, reserved: { gte: r.quantity } }, data: { reserved: { decrement: r.quantity } } })
    if (updated.count !== 1) continue
    await tx.inventoryMovement.create({ data: { inventoryId: r.inventoryId, type: InventoryMovementType.SALE_RELEASE, quantity: r.quantity, reason, referenceId } })
  }
}

// Releases up to `quantity` units of reserved stock for a single product/variant, used when an
// order edit reduces a line item's quantity after checkout already reserved stock for it. Unlike
// releaseOrderReservations (which walks an order's full reservation history), this is a
// best-effort partial release against the row's current `reserved` pool - reserved is tracked as
// a shared aggregate on InventoryItem, not partitioned per order, so this mirrors how
// reserveStock/releaseOrderReservations already treat it.
export async function releaseReservedQuantity(tx: any, product: any, variantId: string | null | undefined, quantity: number, referenceId: string, reason = 'Order edit adjustment') {
  if (quantity <= 0) return []
  if (sellsWithoutStock(product)) return []

  // An order edit is an online order: never free units held by a shop sale.
  const rows: any[] = sellingRows(product.inventory as any[], variantId, 'online', await getShopLocationId(tx))

  let remaining = quantity
  const releases: Array<{ inventoryId: string; quantity: number }> = []
  for (const row of rows) {
    if (remaining <= 0) break
    const canRelease = Math.min(remaining, row.reserved)
    if (canRelease <= 0) continue

    const affected = await tx.inventoryItem.updateMany({
      where: { id: row.id, reserved: { gte: canRelease } },
      data: { reserved: { decrement: canRelease } },
    })
    if (affected.count !== 1) continue

    await tx.inventoryMovement.create({
      data: {
        inventoryId: row.id,
        type: InventoryMovementType.SALE_RELEASE,
        quantity: canRelease,
        reason,
        referenceId,
      },
    })
    releases.push({ inventoryId: row.id, quantity: canRelease })
    remaining -= canRelease
  }

  return releases
}

export async function releaseOrderReservations(tx: any, orderId: string, reason = 'Order reservation released') {
  const order = await tx.order.findUnique({ where: { id: orderId } })
  if (!order) throw userError('Order not found')

  const reservations = (await tx.inventoryMovement.findMany({
    where: { type: InventoryMovementType.SALE_RESERVATION, referenceId: order.orderNumber },
    orderBy: { createdAt: 'asc' },
  })) as ReservationMovement[]

  for (const reservation of reservations) {
    const [released, fulfilled] = await Promise.all([
      tx.inventoryMovement.aggregate({
        _sum: { quantity: true },
        where: { inventoryId: reservation.inventoryId, referenceId: order.orderNumber, type: InventoryMovementType.SALE_RELEASE },
      }),
      tx.inventoryMovement.aggregate({
        _sum: { quantity: true },
        where: { inventoryId: reservation.inventoryId, referenceId: order.orderNumber, type: InventoryMovementType.SALE_FULFILLMENT },
      }),
    ])

    const remaining = Math.max(0, reservation.quantity - (released._sum.quantity ?? 0) - (fulfilled._sum.quantity ?? 0))
    if (!remaining) continue

    const updated = await tx.inventoryItem.updateMany({
      where: { id: reservation.inventoryId, reserved: { gte: remaining } },
      data: { reserved: { decrement: remaining } },
    })
    if (updated.count !== 1) {
      throw new Error(`Unable to release reserved stock for order ${order.orderNumber}`)
    }

    await tx.inventoryMovement.create({
      data: {
        inventoryId: reservation.inventoryId,
        type: InventoryMovementType.SALE_RELEASE,
        quantity: remaining,
        reason,
        referenceId: order.orderNumber,
      },
    })
  }
}

export async function fulfillOrderStock(tx: any, orderId: string): Promise<string[]> {
  const affectedInventoryIds = new Set<string>()
  const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: { include: { product: true } } } })
  if (!order) throw userError('Order not found')

  const reservations = (await tx.inventoryMovement.findMany({
    where: { referenceId: order.orderNumber, type: InventoryMovementType.SALE_RESERVATION },
    orderBy: { createdAt: 'asc' },
  })) as ReservationMovement[]

  const [releasedRows, fulfilledRows] = (await Promise.all([
    tx.inventoryMovement.findMany({
      where: { referenceId: order.orderNumber, type: InventoryMovementType.SALE_RELEASE },
      select: { inventoryId: true, quantity: true },
    }),
    tx.inventoryMovement.findMany({
      where: { referenceId: order.orderNumber, type: InventoryMovementType.SALE_FULFILLMENT },
      select: { inventoryId: true, quantity: true },
    }),
  ])) as [InventoryMovementRow[], InventoryMovementRow[]]

  const releasedByInventory = new Map<string, number>()
  for (const row of releasedRows) releasedByInventory.set(row.inventoryId, (releasedByInventory.get(row.inventoryId) ?? 0) + row.quantity)

  const fulfilledByInventory = new Map<string, number>()
  for (const row of fulfilledRows) fulfilledByInventory.set(row.inventoryId, (fulfilledByInventory.get(row.inventoryId) ?? 0) + row.quantity)

  const remainingReservationByInventory = new Map<string, number>()
  for (const reservation of reservations) {
    const remaining = Math.max(0, reservation.quantity - (releasedByInventory.get(reservation.inventoryId) ?? 0) - (fulfilledByInventory.get(reservation.inventoryId) ?? 0))
    if (remaining > 0) remainingReservationByInventory.set(reservation.inventoryId, (remainingReservationByInventory.get(reservation.inventoryId) ?? 0) + remaining)
  }

  const inventoryRows = (await tx.inventoryItem.findMany({
    where: { id: { in: [...remainingReservationByInventory.keys()] } },
    select: { id: true, productId: true, variantId: true },
  })) as InventoryAllocationRow[]
  const inventoryById = new Map<string, InventoryAllocationRow>(inventoryRows.map(row => [row.id, row]))

  const demands = new Map<string, { productId: string; variantId: string | null; quantity: number; name: string }>()
  for (const item of order.items) {
    if (sellsWithoutStock(item.product)) continue

    const dedicatedVariantRows = await tx.inventoryItem.count({ where: { productId: item.productId, variantId: item.variantId ?? undefined } })
    const usesDedicatedVariant = !!item.variantId && dedicatedVariantRows > 0
    const key = usesDedicatedVariant ? `${item.productId}:variant:${item.variantId}` : `${item.productId}:shared`
    const current = demands.get(key)
    if (current) current.quantity += item.quantity
    else demands.set(key, { productId: item.productId, variantId: usesDedicatedVariant ? item.variantId : null, quantity: item.quantity, name: item.name })
  }

  for (const demand of demands.values()) {
    const eligibleReservations = reservations.filter((reservation: ReservationMovement) => {
      const inventory = inventoryById.get(reservation.inventoryId)
      if (!inventory) return false
      if (demand.variantId) return inventory.productId === demand.productId && inventory.variantId === demand.variantId
      return inventory.productId === demand.productId && inventory.variantId === null
    })

    let remaining = demand.quantity
    for (const reservation of eligibleReservations) {
      if (remaining <= 0) break
      const availableReserved = remainingReservationByInventory.get(reservation.inventoryId) ?? 0
      const qty = Math.min(remaining, availableReserved)
      if (!qty) continue

      const updated = await tx.inventoryItem.updateMany({
        where: { id: reservation.inventoryId, quantity: { gte: qty }, reserved: { gte: qty } },
        data: { quantity: { decrement: qty }, reserved: { decrement: qty } },
      })
      if (updated.count !== 1) throw new Error(`Unable to fulfill stock for ${demand.name}`)
      affectedInventoryIds.add(reservation.inventoryId)

      await tx.inventoryMovement.create({
        data: {
          inventoryId: reservation.inventoryId,
          type: InventoryMovementType.SALE_FULFILLMENT,
          quantity: qty,
          reason: 'Order fulfilled',
          referenceId: order.orderNumber,
        },
      })
      remainingReservationByInventory.set(reservation.inventoryId, availableReserved - qty)
      remaining -= qty
    }

    if (remaining > 0) throw new Error(`Unable to fulfill stock for ${demand.name}`)
  }

  return [...affectedInventoryIds]
}

// A shipped order that comes back (a refused cash-on-delivery parcel, an address the courier
// couldn't find) and is cancelled: what was shipped goes back on the shelf it came from.
// Anything a return already restocked for this order is not counted twice.
export async function restockShippedOrder(tx: any, orderNumber: string, reason = 'Returned to sender: order cancelled after shipping'): Promise<string[]> {
  const [shipped, restocked] = (await Promise.all([
    tx.inventoryMovement.findMany({ where: { referenceId: orderNumber, type: InventoryMovementType.SALE_FULFILLMENT }, select: { inventoryId: true, quantity: true } }),
    tx.inventoryMovement.findMany({ where: { referenceId: orderNumber, type: InventoryMovementType.RETURN }, select: { inventoryId: true, quantity: true } }),
  ])) as [InventoryMovementRow[], InventoryMovementRow[]]
  const remaining = new Map<string, number>()
  for (const row of shipped) remaining.set(row.inventoryId, (remaining.get(row.inventoryId) ?? 0) + row.quantity)
  for (const row of restocked) remaining.set(row.inventoryId, (remaining.get(row.inventoryId) ?? 0) - row.quantity)
  const touched: string[] = []
  for (const [inventoryId, quantity] of remaining) {
    if (quantity <= 0) continue
    const updated = await tx.inventoryItem.updateMany({ where: { id: inventoryId }, data: { quantity: { increment: quantity } } })
    if (updated.count !== 1) continue
    await tx.inventoryMovement.create({ data: { inventoryId, type: InventoryMovementType.RETURN, quantity, reason, referenceId: orderNumber } })
    touched.push(inventoryId)
  }
  return touched
}
