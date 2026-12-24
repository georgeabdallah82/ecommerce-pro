import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { MAX_COUNT, allocateBatches, daysLeft, difference, expiryBucket, takeTotals, type ExpiryBucket } from '@/lib/stock-control'

// Stock takes, batches and expiry, the database side (docs/erp-stock-control-2026-12.md). Every write runs in one
// transaction with its activity log entry. Stock is changed with the inventory row locked (FOR UPDATE), so a sale at
// the same moment is taken before or after, never half-way. Adjustments carry the product's average cost, and the
// books post them (lib/accounting-sync.ts).

type Tx = Prisma.TransactionClient
type Actor = { id: string }
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const id40 = (v: unknown) => text(v, 40)
const validDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const iso = (d: Date) => d.toISOString().slice(0, 10)
const log = (tx: Tx, actorId: string, action: string, entity: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity, entityId, metadataJson: JSON.stringify(metadata) } })
const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`

async function nextNumber(tx: Tx, counter: string, prefix: string) {
  const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES (${counter}, 1, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
  return `${prefix}-${String(rows[0].value).padStart(5, '0')}`
}

const itemSelect = { id: true, quantity: true, reserved: true, locationId: true, productId: true, variantId: true, location: { select: { name: true } }, product: { select: { name: true, sku: true, costPrice: true } }, variant: { select: { name: true, sku: true } } } as const
type ItemRow = Prisma.InventoryItemGetPayload<{ select: typeof itemSelect }>
const itemView = (i: ItemRow) => ({
  inventoryId: i.id, name: i.product.name, variant: i.variant?.name && i.variant.name !== 'Default Title' ? i.variant.name : '', sku: i.variant?.sku || i.product.sku || '',
  location: i.location?.name || 'Main stock', locationId: i.locationId, onHand: i.quantity, reserved: i.reserved, unitCost: i.product.costPrice,
})

export async function locations() {
  const rows = await db.storeLocation.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const main = await db.inventoryItem.count({ where: { locationId: null } })
  return [...(main ? [{ id: '', name: 'Main stock' }] : []), ...rows]
}

// Stock items to add to a count or a batch: by barcode or SKU (exact), else by name; in one location when given.
export async function findItems(q: unknown, locationId?: unknown) {
  const query = text(q, 80)
  if (query.length < 2) return []
  const loc = locationId === undefined ? undefined : (text(locationId, 40) || null)
  const exact = { equals: query, mode: 'insensitive' as const }
  const rows = await db.inventoryItem.findMany({
    where: {
      ...(loc !== undefined ? { locationId: loc } : {}),
      OR: [
        { variant: { OR: [{ barcode: query }, { sku: exact }] } },
        { variantId: null, product: { OR: [{ barcode: query }, { sku: exact }] } },
        { product: { name: { contains: query, mode: 'insensitive' } } },
      ],
    },
    select: itemSelect, take: 25, orderBy: { product: { name: 'asc' } },
  })
  return rows.map(itemView)
}

// ---------------------------------------------------------------- stock takes

export async function listTakes() {
  const takes = await db.stockTake.findMany({ orderBy: { createdAt: 'desc' }, take: 60, include: { _count: { select: { lines: true } } } })
  const locs = new Map((await db.storeLocation.findMany({ select: { id: true, name: true } })).map(l => [l.id, l.name]))
  return takes.map(t => ({ id: t.id, number: t.number, location: t.locationId ? locs.get(t.locationId) ?? 'Removed location' : 'Main stock', status: t.status, note: t.note, lines: t._count.lines, createdAt: t.createdAt.toISOString(), postedAt: t.postedAt?.toISOString() ?? null, valueGain: t.valueGain, valueLoss: t.valueLoss }))
}

export async function takeDetail(id: unknown) {
  const take = await db.stockTake.findUnique({ where: { id: id40(id) }, include: { lines: { orderBy: { countedAt: 'desc' } } } })
  if (!take) throw userError('Stock take not found.', 404)
  const items = take.lines.length ? await db.inventoryItem.findMany({ where: { id: { in: take.lines.map(l => l.inventoryId) } }, select: itemSelect }) : []
  const byId = new Map(items.map(i => [i.id, i]))
  const location = take.locationId ? (await db.storeLocation.findUnique({ where: { id: take.locationId }, select: { name: true } }))?.name ?? 'Removed location' : 'Main stock'
  const lines = take.lines.map(l => {
    const i = byId.get(l.inventoryId)
    const unitCost = take.status === 'POSTED' ? l.unitCost : i?.product.costPrice ?? null
    return { id: l.id, ...(i ? itemView(i) : { inventoryId: l.inventoryId, name: 'Removed product', variant: '', sku: '', location, locationId: take.locationId, onHand: 0, reserved: 0, unitCost: null }), expected: l.expected, counted: l.counted, difference: difference(l), unitCost, countedAt: l.countedAt.toISOString() }
  })
  return {
    id: take.id, number: take.number, status: take.status, note: take.note, location, locationId: take.locationId,
    createdAt: take.createdAt.toISOString(), postedAt: take.postedAt?.toISOString() ?? null,
    lines, totals: takeTotals(lines.map(l => ({ expected: l.expected, counted: l.counted, unitCost: l.unitCost }))),
  }
}

export async function startTake(actor: Actor, input: { locationId?: unknown; note?: unknown }) {
  const locationId = text(input.locationId, 40) || null
  if (locationId && !(await db.storeLocation.findUnique({ where: { id: locationId }, select: { id: true } }))) throw userError('Choose a location.', 400)
  return db.$transaction(async tx => {
    await lock(tx, `stocktake-location:${locationId ?? 'main'}`)
    const open = await tx.stockTake.findFirst({ where: { locationId, status: 'OPEN' }, select: { number: true } })
    if (open) throw userError(`${open.number} is still open for this location. Finish or cancel it first.`, 409, 'TAKE_OPEN')
    const take = await tx.stockTake.create({ data: { number: await nextNumber(tx, 'stockTake', 'ST'), locationId, note: text(input.note, 200) || null, createdById: actor.id } })
    await log(tx, actor.id, 'stock_take.started', 'StockTake', take.id, { number: take.number, locationId })
    return take
  })
}

// A count for one item: what the system shows right now is kept with it, so sales before posting don't count as
// missing stock. Counting the same item again replaces the count.
export async function countItem(actor: Actor, input: { takeId?: unknown; inventoryId?: unknown; counted?: unknown }) {
  const counted = Number(input.counted)
  if (!Number.isInteger(counted) || counted < 0 || counted > MAX_COUNT) throw userError('Enter how many are there (0 or more).', 400)
  return db.$transaction(async tx => {
    const take = await tx.stockTake.findUnique({ where: { id: id40(input.takeId) } })
    if (!take) throw userError('Stock take not found.', 404)
    if (take.status !== 'OPEN') throw userError(`This stock take is ${take.status.toLowerCase()}.`, 409)
    const item = await tx.inventoryItem.findUnique({ where: { id: id40(input.inventoryId) }, select: { id: true, quantity: true, locationId: true } })
    if (!item) throw userError('That stock item is not available.', 404)
    if (item.locationId !== take.locationId) throw userError('That item is kept in another location; count it in that location\'s stock take.', 400)
    const line = await tx.stockTakeLine.upsert({
      where: { takeId_inventoryId: { takeId: take.id, inventoryId: item.id } },
      create: { takeId: take.id, inventoryId: item.id, expected: item.quantity, counted, countedById: actor.id },
      update: { expected: item.quantity, counted, countedById: actor.id, countedAt: new Date() },
    })
    return { id: line.id, expected: line.expected, counted: line.counted, difference: difference(line) }
  })
}

export async function removeLine(actor: Actor, input: { takeId?: unknown; lineId?: unknown }) {
  return db.$transaction(async tx => {
    const line = await tx.stockTakeLine.findFirst({ where: { id: id40(input.lineId), takeId: id40(input.takeId) } })
    if (!line) throw userError('That count is not in this stock take.', 404)
    await tx.stockTakeLine.delete({ where: { id: line.id } })
    return { id: line.id }
  })
}

// Post a stock take: every difference found is added to the stock as it is now, in one go, each at the product's
// average cost; the books take the total as stock found or missing. Refused as a whole when an item would end below
// what is reserved for orders not yet shipped.
export async function postTake(actor: Actor, id: unknown) {
  const result = await db.$transaction(async tx => {
    const takeId = id40(id)
    await lock(tx, `stocktake:${takeId}`)
    const take = await tx.stockTake.findUnique({ where: { id: takeId }, include: { lines: { orderBy: { inventoryId: 'asc' } } } })
    if (!take) throw userError('Stock take not found.', 404)
    if (take.status !== 'OPEN') throw userError(`This stock take is already ${take.status.toLowerCase()}.`, 409)
    if (!take.lines.length) throw userError('Nothing has been counted yet.', 400)
    const problems: string[] = []
    const plan: { line: typeof take.lines[number]; quantity: number; next: number; productId: string }[] = []
    for (const line of take.lines) {
      const rows = await tx.$queryRaw<{ quantity: number; reserved: number; productId: string }[]>`SELECT "quantity", "reserved", "productId" FROM "InventoryItem" WHERE "id" = ${line.inventoryId} FOR UPDATE`
      if (!rows.length) { problems.push('a counted item was removed from the shop'); continue }
      const next = rows[0].quantity + difference(line)
      if (next < Math.max(0, rows[0].reserved)) problems.push(`an item would have ${next} on hand with ${rows[0].reserved} reserved for orders`)
      plan.push({ line, quantity: rows[0].quantity, next, productId: rows[0].productId })
    }
    if (problems.length) throw userError(`This stock take can't be posted: ${problems.slice(0, 3).join('; ')}. Count those items again.`, 409, 'TAKE_PROBLEM')
    const costs = new Map((await tx.product.findMany({ where: { id: { in: [...new Set(plan.map(p => p.productId))] } }, select: { id: true, costPrice: true } })).map(p => [p.id, p.costPrice]))
    const reason = `Stock take ${take.number}`
    const changed: string[] = []
    for (const p of plan) {
      const d = difference(p.line)
      const unitCost = costs.get(p.productId) ?? null
      await tx.stockTakeLine.update({ where: { id: p.line.id }, data: { unitCost } })
      if (!d) continue
      await tx.inventoryItem.update({ where: { id: p.line.inventoryId }, data: { quantity: p.next } })
      await tx.inventoryMovement.create({ data: { inventoryId: p.line.inventoryId, type: 'ADJUSTMENT', quantity: d, reason, referenceId: `stocktake:${take.id}`, unitCost: unitCost ?? 0 } })
      changed.push(p.line.inventoryId)
    }
    const totals = takeTotals(plan.map(p => ({ expected: p.line.expected, counted: p.line.counted, unitCost: costs.get(p.productId) ?? null })))
    const posted = await tx.stockTake.update({ where: { id: take.id }, data: { status: 'POSTED', postedAt: new Date(), postedById: actor.id, valueGain: totals.gain, valueLoss: totals.loss } })
    await log(tx, actor.id, 'stock_take.posted', 'StockTake', take.id, { number: take.number, lines: totals.lines, changed: totals.changed, gain: totals.gain, loss: totals.loss, unitsUp: totals.unitsUp, unitsDown: totals.unitsDown })
    return { take: posted, totals, changed }
  })
  return result
}

export async function cancelTake(actor: Actor, id: unknown) {
  return db.$transaction(async tx => {
    const takeId = id40(id)
    await lock(tx, `stocktake:${takeId}`)
    const take = await tx.stockTake.findUnique({ where: { id: takeId } })
    if (!take) throw userError('Stock take not found.', 404)
    if (take.status !== 'OPEN') throw userError(`This stock take is already ${take.status.toLowerCase()}.`, 409)
    const done = await tx.stockTake.update({ where: { id: take.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } })
    await log(tx, actor.id, 'stock_take.cancelled', 'StockTake', take.id, { number: take.number })
    return done
  })
}

// ---------------------------------------------------------------- batches and expiry

export async function loadBatches(now = new Date()) {
  const batches = await db.stockBatch.findMany({ where: { closedAt: null }, orderBy: [{ expiresOn: 'asc' }, { receivedOn: 'asc' }], take: 3000 })
  const ids = [...new Set(batches.map(b => b.inventoryId))]
  const items = ids.length ? await db.inventoryItem.findMany({ where: { id: { in: ids } }, select: itemSelect }) : []
  const byItem = new Map(items.map(i => [i.id, i]))
  const left = new Map<string, number>()
  const without = new Map<string, number>()
  for (const id of ids) {
    const item = byItem.get(id)
    const { remaining, withoutBatch } = allocateBatches(item?.quantity ?? 0, batches.filter(b => b.inventoryId === id))
    for (const [b, n] of remaining) left.set(b, n)
    without.set(id, withoutBatch)
  }
  const rows = batches.map(b => {
    const item = byItem.get(b.inventoryId)
    const remaining = left.get(b.id) ?? 0
    const unitCost = item?.product.costPrice ?? null
    return {
      id: b.id, lot: b.lot, expiresOn: b.expiresOn ? iso(b.expiresOn) : null, receivedOn: iso(b.receivedOn), receivedQty: b.receivedQty, note: b.note,
      remaining, daysLeft: daysLeft(b.expiresOn, now), bucket: expiryBucket(b.expiresOn, now), value: remaining * (unitCost ?? 0), noCost: unitCost == null,
      ...(item ? itemView(item) : { inventoryId: b.inventoryId, name: 'Removed product', variant: '', sku: '', location: '', locationId: b.locationId, onHand: 0, reserved: 0, unitCost: null }),
      withoutBatch: without.get(b.inventoryId) ?? 0,
    }
  })
  const totals = (['expired', 'd30', 'd60', 'd90', 'later', 'none'] as ExpiryBucket[]).map(bucket => {
    const r = rows.filter(x => x.bucket === bucket && x.remaining > 0)
    return { bucket, batches: r.length, units: r.reduce((n, x) => n + x.remaining, 0), value: r.reduce((n, x) => n + x.value, 0) }
  })
  return { rows, totals }
}

export async function recordBatch(actor: Actor, input: { inventoryId?: unknown; lot?: unknown; expiresOn?: unknown; receivedQty?: unknown; receivedOn?: unknown; note?: unknown }) {
  const lot = text(input.lot, 60)
  if (!lot) throw userError('Enter the lot or batch code (as printed on the box).', 400)
  const qty = Number(input.receivedQty)
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_COUNT) throw userError('Enter how many came in this batch.', 400)
  const expiresOn = input.expiresOn ? (validDay(input.expiresOn) ? String(input.expiresOn) : '') : null
  if (expiresOn === '') throw userError('The expiry date is not a date.', 400)
  const receivedOn = input.receivedOn ? (validDay(input.receivedOn) ? String(input.receivedOn) : '') : iso(new Date())
  if (!receivedOn) throw userError('The received date is not a date.', 400)
  if (receivedOn > iso(new Date())) throw userError('The received date cannot be in the future.', 400)
  const item = await db.inventoryItem.findUnique({ where: { id: id40(input.inventoryId) }, select: { id: true, productId: true, variantId: true, locationId: true } })
  if (!item) throw userError('Choose the product.', 400)
  return db.$transaction(async tx => {
    const b = await tx.stockBatch.create({ data: { inventoryId: item.id, productId: item.productId, variantId: item.variantId, locationId: item.locationId, lot, expiresOn: expiresOn ? new Date(`${expiresOn}T00:00:00Z`) : null, receivedQty: qty, receivedOn: new Date(`${receivedOn}T00:00:00Z`), note: text(input.note, 200) || null, createdById: actor.id } })
    await log(tx, actor.id, 'stock_batch.recorded', 'StockBatch', b.id, { lot, expiresOn, receivedQty: qty, inventoryId: item.id })
    return b
  })
}

// A batch entered by mistake. It only describes stock (it never changed the quantity), so deleting it changes no stock.
export async function deleteBatch(actor: Actor, id: unknown) {
  return db.$transaction(async tx => {
    const b = await tx.stockBatch.findUnique({ where: { id: id40(id) } })
    if (!b) throw userError('Batch not found.', 404)
    await tx.stockBatch.delete({ where: { id: b.id } })
    await log(tx, actor.id, 'stock_batch.deleted', 'StockBatch', b.id, { lot: b.lot, receivedQty: b.receivedQty })
    return { id: b.id }
  })
}

// Write off what is left of a batch (expired, recalled, damaged): the stock goes down by that much, at average cost
// into the books, and the batch is closed. What is reserved for orders not yet shipped cannot be written off.
export async function writeOffBatch(actor: Actor, input: { id?: unknown; reason?: unknown }) {
  const why = text(input.reason, 200)
  if (why.length < 3) throw userError('Say why (expired, recalled, damaged).', 400)
  return db.$transaction(async tx => {
    const b = await tx.stockBatch.findUnique({ where: { id: id40(input.id) } })
    if (!b) throw userError('Batch not found.', 404)
    if (b.closedAt) throw userError('This batch is already closed.', 409)
    const rows = await tx.$queryRaw<{ quantity: number; reserved: number }[]>`SELECT "quantity", "reserved" FROM "InventoryItem" WHERE "id" = ${b.inventoryId} FOR UPDATE`
    if (!rows.length) throw userError('That product no longer tracks stock here.', 409)
    const all = await tx.stockBatch.findMany({ where: { inventoryId: b.inventoryId } })
    const qty = allocateBatches(rows[0].quantity, all).remaining.get(b.id) ?? 0
    const next = rows[0].quantity - qty
    if (qty > 0 && next < rows[0].reserved) throw userError(`${rows[0].reserved} of this product are reserved for orders not yet shipped; only ${Math.max(0, rows[0].quantity - rows[0].reserved)} can be written off now.`, 409, 'RESERVED')
    if (qty > 0) {
      const product = await tx.product.findUnique({ where: { id: b.productId }, select: { costPrice: true } })
      await tx.inventoryItem.update({ where: { id: b.inventoryId }, data: { quantity: next } })
      await tx.inventoryMovement.create({ data: { inventoryId: b.inventoryId, type: 'DAMAGE', quantity: -qty, reason: `Lot ${b.lot} written off: ${why}`.slice(0, 1000), referenceId: `batch:${b.id}`, unitCost: product?.costPrice ?? 0 } })
    }
    const closed = await tx.stockBatch.update({ where: { id: b.id }, data: { closedAt: new Date(), closedReason: why, writtenOff: Math.min(qty, b.receivedQty) } })
    await log(tx, actor.id, 'stock_batch.written_off', 'StockBatch', b.id, { lot: b.lot, units: qty, reason: why })
    return { batch: closed, units: qty }
  })
}

// ---------------------------------------------------------------- the till (app/api/pos/products)

export type ExpiredOnShelf = { units: number; lot: string; expiresOn: string }
// Per product, per option ('' = the product itself): expired stock still on the shelf at the till's location (all
// locations when the shop has none set), so the till can warn before it is sold. Worked out like Batches & expiry:
// what is left of each lot comes from the stock on hand, the earliest-expiring taken as sold first.
export async function expiredOnShelf(productIds: string[], locationId: string | null, now = new Date()) {
  const out = new Map<string, Record<string, ExpiredOnShelf>>()
  if (!productIds.length) return out
  const today = iso(now)
  const batches = await db.stockBatch.findMany({ where: { productId: { in: productIds }, closedAt: null, ...(locationId ? { locationId } : {}) } })
  if (!batches.some(b => b.expiresOn && iso(b.expiresOn) < today)) return out
  const items = await db.inventoryItem.findMany({ where: { id: { in: [...new Set(batches.map(b => b.inventoryId))] } }, select: { id: true, quantity: true } })
  for (const item of items) {
    const mine = batches.filter(b => b.inventoryId === item.id)
    const { remaining } = allocateBatches(item.quantity, mine)
    for (const b of mine) {
      const left = remaining.get(b.id) ?? 0
      if (!left || !b.expiresOn || iso(b.expiresOn) >= today) continue
      const byOption = out.get(b.productId) ?? {}
      const key = b.variantId ?? ''
      const was = byOption[key]
      byOption[key] = { units: (was?.units ?? 0) + left, lot: was && iso(b.expiresOn) > was.expiresOn ? was.lot : b.lot, expiresOn: was && iso(b.expiresOn) > was.expiresOn ? was.expiresOn : iso(b.expiresOn) }
      out.set(b.productId, byOption)
    }
  }
  return out
}
