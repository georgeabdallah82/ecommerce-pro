import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Returns to suppliers on a real PostgreSQL (docs/supplier-returns-2026-12.md): stock, what is owed, VAT, the books'
// lines, and the rules the database keeps by itself.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `SR${Date.now()}`
let db: any, pay: typeof import('@/lib/payables-server'), calc: typeof import('@/lib/payables'), sr: typeof import('@/lib/supplier-returns'), acc: typeof import('@/lib/accounting')
let actor: { id: string }, locationId: string
let n = 0

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e)
// A purchase order's bill for `quantity` of a new product at `unitCost`, with that stock on hand at the location.
async function poBill(p: { quantity: number; unitCost: number; vatBps?: number; onHand?: number }) {
  const k = ++n
  const product = await db.product.create({ data: { name: `${stamp} cup ${k}`, slug: `${stamp.toLowerCase()}-${k}`, sku: `${stamp}-${k}`, basePrice: 1000, status: 'ACTIVE' } })
  await db.inventoryItem.create({ data: { productId: product.id, locationId, quantity: p.onHand ?? p.quantity, reserved: 0 } })
  const po = await db.purchaseOrder.create({ data: { number: `PO-${stamp}-${k}`, supplierName: `Supplier ${stamp} ${k}`, locationId, currency: 'USD', status: 'RECEIVED', vatBps: p.vatBps ?? 0 } })
  const bill = await db.$transaction((tx: any) => pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: { ...po, vatBps: p.vatBps ?? 0 }, lines: [{ productId: product.id, variantId: null, description: `Cup ${k}`, quantity: p.quantity, unitCost: p.unitCost }] }))
  const line = await db.supplierBillLine.findFirst({ where: { billId: bill.id } })
  return { bill, line, product }
}
const onHand = async (productId: string) => (await db.inventoryItem.findFirst({ where: { productId, locationId } })).quantity
const owed = async (supplierKey: string) => {
  const [bills, payments] = await Promise.all([db.supplierBill.findMany({ where: { supplierKey } }), db.supplierPayment.findMany({ where: { supplierKey } })])
  return calc.allocateAll(bills, payments).suppliers[0]
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pay = await import('@/lib/payables-server'); calc = await import('@/lib/payables'); sr = await import('@/lib/supplier-returns'); acc = await import('@/lib/accounting')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Returns test', role: 'ADMIN', passwordHash: 'x' } })).id }
  locationId = (await db.storeLocation.create({ data: { name: `Returns ${stamp}`, handle: `returns-${stamp.toLowerCase()}` } })).id
})

describe('returns to suppliers', () => {
  it('takes the goods out of stock, their VAT share off the bill, and the total off what is owed', async () => {
    const { bill, line, product } = await poBill({ quantity: 10, unitCost: 500, vatBps: 1100 })
    assert.equal(bill.total, 5550)
    const r = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Broken in transit', lines: [{ billLineId: line.id, quantity: 4 }] })
    assert.match(r.number, /^RET-\d{5}$/)
    assert.equal(r.vatAmount, 220)
    assert.equal(r.total, 2220)
    assert.equal(await onHand(product.id), 6)
    const s = await owed(bill.supplierKey)
    assert.equal(s.owed, 5550 - 2220)
    const credit = await db.supplierPayment.findUnique({ where: { id: r.paymentId } })
    assert.equal(credit.method, 'RETURN')
    assert.equal(credit.amount, 2220)
    assert.equal(credit.billId, bill.id)
    const move = await db.inventoryMovement.findFirst({ where: { referenceId: r.number } })
    assert.equal(move.quantity, -4)
    assert.equal(move.type, 'RETURN')
    assert.ok(await db.auditLog.findFirst({ where: { entityId: r.id, action: 'payables.goods_returned' } }))
    // The books: payable down, stock and VAT paid back out, balanced; the credit row itself posts nothing.
    const posting = acc.supplierReturnPosting({ ...r, billSource: 'PURCHASE_ORDER' })
    assert.deepEqual(Object.fromEntries(acc.net(posting.lines)), { payable: 2220, stock: -2000, vat_input: -220 })
    assert.deepEqual(acc.supplierPaymentPosting(credit).lines, [])
  })

  it('never more than was billed, across returns; the last return gets exactly the VAT that is left', async () => {
    const { bill, line } = await poBill({ quantity: 3, unitCost: 333, vatBps: 1100 })
    const a = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Wrong colour', lines: [{ billLineId: line.id, quantity: 2 }] })
    const err = await refusal(sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Wrong colour', lines: [{ billLineId: line.id, quantity: 2 }] }))
    assert.match(err!.message, /Only 1 of/)
    const b = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Wrong colour', lines: [{ billLineId: line.id, quantity: 1 }] })
    assert.equal(a.vatAmount + b.vatAmount, bill.vatAmount)
    assert.equal(a.total + b.total, bill.total)
    assert.equal((await owed(bill.supplierKey)).owed, 0)
    // And the database refuses a line past what was billed even when the code is skipped.
    const raw = await refusal(db.supplierReturnLine.create({ data: { returnId: b.id, billLineId: line.id, description: 'x', quantity: 1, unitCost: 333, total: 333 } }))
    assert.match(raw!.message, /never changed|More than was billed/)
  })

  it('money paid back goes to the till or bank and only the rest comes off what is owed; more than the total is refused', async () => {
    const { bill, line } = await poBill({ quantity: 5, unitCost: 1000 })
    assert.match((await refusal(sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Late', lines: [{ billLineId: line.id, quantity: 1 }], refundAmount: 1001, refundMethod: 'CASH' })))!.message, /cannot be more than/)
    assert.match((await refusal(sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Late', lines: [{ billLineId: line.id, quantity: 1 }], refundAmount: 500 })))!.message, /how the supplier paid/)
    const part = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Late', lines: [{ billLineId: line.id, quantity: 2 }], refundAmount: 500, refundMethod: 'CASH' })
    assert.equal((await db.supplierPayment.findUnique({ where: { id: part.paymentId } })).amount, 1500)
    assert.deepEqual(Object.fromEntries(acc.net(acc.supplierReturnPosting({ ...part, billSource: 'PURCHASE_ORDER' }).lines)), { payable: 1500, cash: 500, stock: -2000 })
    const all = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Late', lines: [{ billLineId: line.id, quantity: 1 }], refundAmount: 1000, refundMethod: 'BANK_TRANSFER' })
    assert.equal(all.paymentId, null)
    // Only the 1,500 left on the first return comes off; the second was paid back in full in money.
    assert.equal((await owed(bill.supplierKey)).owed, 5000 - 1500)
  })

  it('refuses goods that are no longer free at the location, and leaves nothing behind', async () => {
    const { bill, line, product } = await poBill({ quantity: 6, unitCost: 200, onHand: 2 })
    const err = await refusal(sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Faulty', lines: [{ billLineId: line.id, quantity: 3 }] }))
    assert.match(err!.message, /Only 2 of .* are free/)
    assert.equal(await onHand(product.id), 2)
    assert.equal(await db.supplierReturn.count({ where: { billId: bill.id } }), 0)
  })

  it('a retried save makes one return; a bill with returns is not voided; a return and its credit never change', async () => {
    const { bill, line } = await poBill({ quantity: 4, unitCost: 250 })
    const clientRef = `${stamp}-retry`
    const [x, y] = await Promise.all([1, 2].map(() => sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Duplicate', clientRef, lines: [{ billLineId: line.id, quantity: 1 }] })))
    assert.equal(x.id, y.id)
    assert.equal(await db.supplierReturn.count({ where: { billId: bill.id } }), 1)
    assert.match((await refusal(pay.voidBill(actor, bill.id, 'Typed twice')))!.message, /cannot be voided/)
    assert.match((await refusal(db.supplierBill.update({ where: { id: bill.id }, data: { voidedAt: new Date(), voidReason: 'x' } })))!.message, /cannot be voided/)
    assert.match((await refusal(pay.voidPayment(actor, x.paymentId!, 'Oops')))!.message, /stays with the return/)
    assert.match((await refusal(db.supplierPayment.update({ where: { id: x.paymentId }, data: { voidedAt: new Date(), voidReason: 'x' } })))!.message, /never voided/)
    assert.match((await refusal(db.supplierReturn.update({ where: { id: x.id }, data: { reason: 'changed' } })))!.message, /never changed/)
    assert.match((await refusal(db.supplierReturn.delete({ where: { id: x.id } })))!.message, /never changed/)
  })

  it('a bill typed in by hand: nothing leaves stock, and the books reduce supplier costs', async () => {
    const bill = await pay.createBill(actor, { supplierName: `Hand ${stamp}`, issuedOn: new Date().toISOString().slice(0, 10), lines: [{ description: 'Boxes', quantity: 10, unitCost: 100 }] })
    const line = await db.supplierBillLine.findFirst({ where: { billId: bill.id } })
    const r = await sr.createSupplierReturn(actor, { billId: bill.id, reason: 'Too many', lines: [{ billLineId: line.id, quantity: 3 }] })
    assert.equal(r.locationId, null)
    assert.equal(await db.inventoryMovement.count({ where: { referenceId: r.number } }), 0)
    assert.deepEqual(Object.fromEntries(acc.net(acc.supplierReturnPosting({ ...r, billSource: 'MANUAL' }).lines)), { payable: 300, supplier_costs: -300 })
  })

  it('refuses a voided bill, a missing reason, a line from another bill', async () => {
    const one = await poBill({ quantity: 2, unitCost: 100 })
    const two = await poBill({ quantity: 2, unitCost: 100 })
    assert.match((await refusal(sr.createSupplierReturn(actor, { billId: one.bill.id, reason: 'x', lines: [{ billLineId: one.line.id, quantity: 1 }] })))!.message, /why/)
    assert.match((await refusal(sr.createSupplierReturn(actor, { billId: one.bill.id, reason: 'Wrong', lines: [{ billLineId: two.line.id, quantity: 1 }] })))!.message, /not on this bill/)
    await pay.voidBill(actor, two.bill.id, 'Entered by mistake')
    assert.match((await refusal(sr.createSupplierReturn(actor, { billId: two.bill.id, reason: 'Wrong', lines: [{ billLineId: two.line.id, quantity: 1 }] })))!.message, /voided/)
  })
})
