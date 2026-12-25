import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockSupplier, nextNumber } from '@/lib/payables-server'
import { MAX_AMOUNT, utcDay } from '@/lib/payables'
import { REFUND_METHODS, returnVat } from '@/lib/supplier-returns-shared'

export { REFUND_LABELS, REFUND_METHODS, returnVat } from '@/lib/supplier-returns-shared'

// Returns to suppliers (docs/supplier-returns-2026-12.md): goods sent back from one of a supplier's bills.
//
// - Lines come from the bill, at its unit costs, never more than was billed (the database checks it too).
// - The return's VAT is the bill's VAT in the same proportion as the goods, never more than the bill's VAT left.
// - A purchase order's bill put the goods into stock, so the return takes them out of the order's location. A bill typed
//   in by hand did not, so nothing leaves stock and the books reduce supplier costs instead.
// - Money the supplier pays back now goes to the till or bank. The rest is a SupplierPayment with method RETURN for that
//   bill: what is owed goes down, and anything beyond the bill's balance is credit for their next bills.

type Tx = Prisma.TransactionClient
type Actor = { id: string }

// What can still go back from a bill: each line with how many were billed and already returned.
export async function returnable(billId: string, tx: Tx | typeof db = db) {
  const bill = await tx.supplierBill.findUnique({ where: { id: billId }, include: { lines: { orderBy: { id: 'asc' } }, returns: { include: { lines: true }, orderBy: { createdAt: 'asc' } } } })
  if (!bill) return null
  const returnedBy = new Map<string, number>()
  for (const r of bill.returns) for (const l of r.lines) returnedBy.set(l.billLineId, (returnedBy.get(l.billLineId) ?? 0) + l.quantity)
  const po = bill.purchaseOrderId ? await tx.purchaseOrder.findUnique({ where: { id: bill.purchaseOrderId }, select: { id: true, number: true, locationId: true, location: { select: { name: true } } } }) : null
  return {
    bill: { id: bill.id, number: bill.number, supplierName: bill.supplierName, supplierKey: bill.supplierKey, currency: bill.currency, total: bill.total, vatAmount: bill.vatAmount, source: bill.source, voided: !!bill.voidedAt, issuedOn: bill.issuedOn.toISOString() },
    // Goods leave stock only for a purchase order's bill, from the location they arrived at.
    stock: bill.source === 'PURCHASE_ORDER' && po?.locationId ? { locationId: po.locationId, locationName: po.location?.name ?? 'the receiving location', purchaseOrder: po.number } : null,
    lines: bill.lines.map(l => ({ id: l.id, description: l.description, productId: l.productId, variantId: l.variantId, unitCost: l.unitCost, billed: l.quantity, returned: returnedBy.get(l.id) ?? 0, left: l.quantity - (returnedBy.get(l.id) ?? 0) })),
    vatReturned: bill.returns.reduce((n, r) => n + r.vatAmount, 0),
    returns: bill.returns.map(r => ({ id: r.id, number: r.number, total: r.total, vatAmount: r.vatAmount, refundAmount: r.refundAmount, refundMethod: r.refundMethod, reason: r.reason, issuedOn: r.issuedOn.toISOString() })),
  }
}

export type ReturnInput = { billId?: unknown; lines?: unknown; reason?: unknown; refundAmount?: unknown; refundMethod?: unknown; clientRef?: unknown }

const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export async function createSupplierReturn(actor: Actor, input: ReturnInput) {
  const billId = text(input.billId, 60)
  if (!billId) throw userError('Choose the bill the goods came on.', 400)
  const reason = text(input.reason, 300)
  if (reason.length < 3) throw userError('Say why the goods are going back (at least 3 letters).', 400)
  const raw = Array.isArray(input.lines) ? input.lines : []
  const wanted = new Map<string, number>()
  for (const x of raw) {
    const id = text((x as { billLineId?: unknown })?.billLineId, 60)
    const q = Number((x as { quantity?: unknown })?.quantity)
    if (!id || q === 0 || (x as { quantity?: unknown })?.quantity === '' ) continue
    if (!Number.isInteger(q) || q < 0) throw userError('Quantities are whole numbers.', 400)
    wanted.set(id, (wanted.get(id) ?? 0) + q)
  }
  if (!wanted.size) throw userError('Enter how many of at least one line go back.', 400)
  const refundAmount = input.refundAmount === undefined || input.refundAmount === null || input.refundAmount === '' ? 0 : Number(input.refundAmount)
  if (!Number.isInteger(refundAmount) || refundAmount < 0 || refundAmount > MAX_AMOUNT) throw userError('The money paid back must be an amount of 0 or more.', 400)
  const refundMethod = refundAmount > 0 ? text(input.refundMethod, 20) : ''
  if (refundAmount > 0 && !(REFUND_METHODS as readonly string[]).includes(refundMethod)) throw userError('Choose how the supplier paid the money back.', 400)
  const clientRef = text(input.clientRef, 80) || null

  if (clientRef) {
    const again = await db.supplierReturn.findUnique({ where: { clientRef }, include: { lines: true } })
    if (again) return again
  }
  try {
    return await db.$transaction(async tx => {
      const head = await tx.supplierBill.findUnique({ where: { id: billId }, select: { supplierKey: true } })
      if (!head) throw userError('Bill not found.', 404)
      // One write at a time for this supplier: two returns at once cannot both take the last units.
      await lockSupplier(tx, head.supplierKey)
      const r = await returnable(billId, tx)
      if (!r) throw userError('Bill not found.', 404)
      if (r.bill.voided) throw userError('This bill was voided, so nothing can be returned from it.', 409)
      const lines = []
      for (const [id, quantity] of wanted) {
        const l = r.lines.find(x => x.id === id)
        if (!l) throw userError('A line is not on this bill.', 400)
        if (quantity > l.left) throw userError(l.left > 0 ? `Only ${l.left} of "${l.description}" can still go back.` : `"${l.description}" was already returned in full.`, 409)
        lines.push({ ...l, quantity, total: quantity * l.unitCost })
      }
      const goods = lines.reduce((n, l) => n + l.total, 0)
      if (goods < 1) throw userError('These lines are worth nothing on the bill, so there is nothing to take back.', 400)
      const vatAmount = returnVat({ billTotal: r.bill.total, billVat: r.bill.vatAmount, vatReturned: r.vatReturned, goods })
      const total = goods + vatAmount
      if (refundAmount > total) throw userError(`The money paid back cannot be more than the return's total (${(total / 100).toFixed(2)}).`, 400)

      // The goods leave the location they arrived at, if there are enough there that nobody has reserved.
      const issuedOn = new Date(utcDay(new Date()))
      const number = await nextNumber(tx, 'supplierReturn', 'RET')
      if (r.stock) {
        for (const l of lines) {
          if (!l.productId) continue
          const inv = await tx.inventoryItem.findFirst({ where: { productId: l.productId, variantId: l.variantId, locationId: r.stock.locationId } })
          const free = inv ? inv.quantity - inv.reserved : 0
          if (!inv || free < l.quantity) throw userError(`Only ${Math.max(0, free)} of "${l.description}" are free at ${r.stock.locationName}, so ${l.quantity} cannot go back.`, 409)
          // Bound to the quantity just read, so a sale at the same moment cannot take the same units.
          const moved = await tx.inventoryItem.updateMany({ where: { id: inv.id, quantity: inv.quantity }, data: { quantity: { decrement: l.quantity } } })
          if (moved.count !== 1) throw userError('The stock just changed. Please try again.', 409)
          await tx.inventoryMovement.create({ data: { inventoryId: inv.id, type: 'RETURN', quantity: -l.quantity, reason: `Returned to ${r.bill.supplierName}: ${reason}`.slice(0, 1000), referenceId: number } })
        }
      }

      const credit = total - refundAmount
      const payment = credit > 0 ? await tx.supplierPayment.create({ data: {
        number: await nextNumber(tx, 'supplierPayment', 'PAY'), supplierName: r.bill.supplierName, supplierKey: r.bill.supplierKey, billId: r.bill.id,
        amount: credit, currency: r.bill.currency, method: 'RETURN', paidOn: issuedOn, reference: number, notes: reason, createdById: actor.id,
      } }) : null
      const created = await tx.supplierReturn.create({
        data: {
          number, billId: r.bill.id, supplierName: r.bill.supplierName, supplierKey: r.bill.supplierKey, currency: r.bill.currency, total, vatAmount, reason, issuedOn,
          locationId: r.stock?.locationId ?? null, refundMethod: refundAmount > 0 ? refundMethod : null, refundAmount, paymentId: payment?.id ?? null, createdById: actor.id, clientRef,
          lines: { create: lines.map(l => ({ billLineId: l.id, description: l.description, productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitCost: l.unitCost, total: l.total })) },
        },
        include: { lines: true },
      })
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'payables.goods_returned', entity: 'SupplierReturn', entityId: created.id, metadataJson: JSON.stringify({ number, bill: r.bill.number, supplier: r.bill.supplierName, total, vat: vatAmount, refund: refundAmount, refundMethod: refundMethod || null, credit, stockFrom: r.stock?.locationName ?? null, lines: lines.map(l => ({ description: l.description, quantity: l.quantity })) }) } })
      return created
    })
  } catch (e) {
    // A retried save that lost the race to its twin: hand back the one that was made.
    if (clientRef && (e as { code?: string })?.code === 'P2002') {
      const again = await db.supplierReturn.findUnique({ where: { clientRef }, include: { lines: true } })
      if (again) return again
    }
    throw e
  }
}
