import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { approvalGate } from '@/lib/approvals'
import { getStoreCurrency } from '@/lib/store-currency'
import { supplierKey as keyOf } from '@/lib/suppliers'
import { AUTO_BILL_KEY, MAX_AMOUNT, PAYMENT_METHODS, TERMS_KEY, allocate, billLinesFromReceipt, dueDateFor, receiptVat, readTerms, termsFor, utcDay, type BillRow, type PaymentRow, type ReceiptLine } from '@/lib/payables'

// Supplier bills and payments, the database side (docs/erp-payables-2026-12.md). Every write:
// - runs in one transaction that first locks the supplier, so two people paying the same supplier at once are taken
//   one after the other, each seeing what the other left;
// - is recorded in the activity log inside that same transaction (a save is never kept without its log entry);
// - can carry a clientRef, so a retried save (a double tap, a dropped connection) makes one row, not two.
// The database itself refuses deleting them or changing their money afterwards (migration erp_payables).

type Tx = Prisma.TransactionClient
type Actor = { id: string }
const DAY = 86_400_000

const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null

// A day typed as YYYY-MM-DD (or empty for today), as UTC midnight. Not before 2000, not after tomorrow.
export function parseDay(value: unknown, label: string, now = new Date()) {
  const raw = text(value, 10)
  const day = raw ? (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T00:00:00Z`) : NaN) : utcDay(now)
  if (!Number.isFinite(day)) throw userError(`${label} must be a date like 2026-12-24.`, 400)
  if (day < Date.UTC(2000, 0, 1) || day > utcDay(now) + DAY) throw userError(`${label} cannot be in the future.`, 400)
  return new Date(day)
}

// Cents from a whole number of cents (the screens send cents).
function cents(value: unknown, label: string, { min = 1 } = {}) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > MAX_AMOUNT) throw userError(`${label} must be between ${(min / 100).toFixed(2)} and ${(MAX_AMOUNT / 100).toLocaleString('en-US')}.`, 400)
  return n
}

function supplier(value: unknown) {
  const name = text(value, 80)
  if (!name) throw userError('Choose the supplier.', 400)
  return { name, key: keyOf(name) }
}

const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }

// BILL-00001, PAY-00001: one counter each, taken inside the transaction so two saves never share a number.
export async function nextNumber(tx: Tx, counter: string, prefix: string) {
  const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES (${counter}, 1, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
  return `${prefix}-${String(rows[0].value).padStart(5, '0')}`
}

// Held until the transaction ends: every write for this supplier waits for the one before.
export async function lockSupplier(tx: Tx, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payables:${key}`}))`
}

const billSelect = { id: true, number: true, supplierKey: true, supplierName: true, currency: true, total: true, issuedOn: true, dueOn: true, createdAt: true, voidedAt: true, reference: true, voidReason: true, purchaseOrderId: true, source: true } as const
const paymentSelect = { id: true, number: true, supplierKey: true, supplierName: true, currency: true, amount: true, paidOn: true, createdAt: true, billId: true, voidedAt: true, method: true, reference: true, voidReason: true } as const

async function ledger(tx: Tx, key: string, currency?: string) {
  const where = currency ? { supplierKey: key, currency } : { supplierKey: key }
  const [bills, payments] = await Promise.all([
    tx.supplierBill.findMany({ where, select: billSelect }),
    tx.supplierPayment.findMany({ where, select: paymentSelect }),
  ])
  return { bills: bills as BillRow[], payments: payments as PaymentRow[] }
}

async function terms(tx: Tx) {
  return readTerms((await tx.setting.findUnique({ where: { key: TERMS_KEY }, select: { value: true } }))?.value)
}

const log = (tx: Tx, actorId: string | null, action: string, entity: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity, entityId, metadataJson: JSON.stringify(metadata) } })

export type BillInput = { supplierName?: unknown; reference?: unknown; issuedOn?: unknown; dueOn?: unknown; currency?: unknown; notes?: unknown; clientRef?: unknown; lines?: unknown; vatAmount?: unknown }

// A bill entered by hand: transport, a service, or goods bought without a purchase order.
export async function createBill(actor: Actor, input: BillInput, now = new Date()) {
  const who = supplier(input.supplierName)
  const issuedOn = parseDay(input.issuedOn, 'The bill date', now)
  const rawLines = Array.isArray(input.lines) ? input.lines.slice(0, 201) : []
  if (!rawLines.length) throw userError('Add at least one line.', 400)
  if (rawLines.length > 200) throw userError('A bill can have up to 200 lines.', 400)
  const lines = rawLines.map((l: any, i: number) => {
    const description = text(l?.description, 200)
    if (!description) throw userError(`Line ${i + 1} needs a description.`, 400)
    const quantity = Number(l?.quantity ?? 1)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) throw userError(`Line ${i + 1}: the quantity must be a whole number from 1.`, 400)
    const unitCost = cents(l?.unitCost, `Line ${i + 1}: the price`, { min: 0 })
    return { description, quantity, unitCost, total: quantity * unitCost, productId: optional(l?.productId, 40), variantId: optional(l?.variantId, 40) }
  })
  const linesTotal = lines.reduce((n, l) => n + l.total, 0)
  // VAT the supplier charged, added to the lines (docs/vat-summary-2026-12.md): reclaimed, not a cost.
  const vatAmount = input.vatAmount === undefined || input.vatAmount === null || input.vatAmount === '' ? 0 : cents(input.vatAmount, 'The VAT', { min: 0 })
  const total = linesTotal + vatAmount
  if (linesTotal < 1 || total > MAX_AMOUNT) throw userError('The bill total must be more than 0 and at most 10,000,000.', 400)
  const currency = text(input.currency, 3).toUpperCase() || await getStoreCurrency()
  if (!/^[A-Z]{3}$/.test(currency)) throw userError('Unknown currency.', 400)
  const clientRef = clientRefOf(input.clientRef)

  return db.$transaction(async tx => {
    if (clientRef) {
      const same = await tx.supplierBill.findUnique({ where: { clientRef }, include: { lines: true } })
      if (same) return same
    }
    await lockSupplier(tx, who.key)
    const dueOn = input.dueOn ? parseDay(input.dueOn, 'The due date', new Date(Date.now() + 3650 * DAY)) : dueDateFor(issuedOn, termsFor(await terms(tx), who.key))
    if (dueOn < issuedOn) throw userError('The due date cannot be before the bill date.', 400)
    const number = await nextNumber(tx, 'supplierBill', 'BILL')
    const bill = await tx.supplierBill.create({
      data: { number, supplierName: who.name, supplierKey: who.key, source: 'MANUAL', reference: optional(input.reference, 60), currency, total, vatAmount, issuedOn, dueOn, notes: optional(input.notes, 500), createdById: actor.id, clientRef, lines: { create: lines } },
      include: { lines: true },
    })
    await log(tx, actor.id, 'payables.bill_created', 'SupplierBill', bill.id, { number, supplier: who.name, total, vat: vatAmount, currency, source: 'MANUAL' })
    return bill
  })
}

// Inside the purchase order receipt's own transaction (app/api/admin/purchase-orders/[id]): the supplier's bill for
// what just arrived, at the order's unit costs, plus the supplier's VAT at the order's rate (docs/purchase-vat-2026-12.md).
// Nothing when the order names no supplier, nothing arrived at a cost, or the owner turned it off (Payables > Settings).
export async function billForReceipt(tx: Tx, input: { actorId: string; purchaseOrder: { id: string; number: string; supplierName: string | null; currency: string; vatBps?: number }; lines: ReceiptLine[] }) {
  const name = text(input.purchaseOrder.supplierName, 80)
  if (!name) return null
  const setting = await tx.setting.findUnique({ where: { key: AUTO_BILL_KEY }, select: { value: true } })
  if (setting?.value === 'false') return null
  const lines = billLinesFromReceipt(input.lines)
  const linesTotal = lines.reduce((n, l) => n + l.total, 0)
  if (linesTotal < 1) return null
  const vatAmount = receiptVat(linesTotal, input.purchaseOrder.vatBps ?? 0)
  const total = linesTotal + vatAmount
  if (total > MAX_AMOUNT) throw userError('This delivery is worth more than one bill can hold; receive it in parts.', 400)
  const key = keyOf(name)
  await lockSupplier(tx, key)
  const issuedOn = new Date(utcDay(new Date()))
  const number = await nextNumber(tx, 'supplierBill', 'BILL')
  const bill = await tx.supplierBill.create({
    data: { number, supplierName: name, supplierKey: key, source: 'PURCHASE_ORDER', purchaseOrderId: input.purchaseOrder.id, reference: input.purchaseOrder.number, currency: input.purchaseOrder.currency, total, vatAmount, issuedOn, dueOn: dueDateFor(issuedOn, termsFor(await terms(tx), key)), createdById: input.actorId, lines: { create: lines } },
  })
  await log(tx, input.actorId, 'payables.bill_created', 'SupplierBill', bill.id, { number, supplier: name, total, vat: vatAmount, currency: bill.currency, source: 'PURCHASE_ORDER', purchaseOrder: input.purchaseOrder.number })
  return bill
}

export type PaymentInput = { supplierName?: unknown; billId?: unknown; amount?: unknown; currency?: unknown; method?: unknown; paidOn?: unknown; reference?: unknown; notes?: unknown; clientRef?: unknown; payAhead?: unknown }

// Money paid to a supplier. More than is owed is refused unless payAhead says it is on purpose (a deposit).
export async function recordPayment(actor: Actor, input: PaymentInput) {
  const who = supplier(input.supplierName)
  const amount = cents(input.amount, 'The amount')
  const method = text(input.method, 20).toUpperCase()
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) throw userError('Choose how it was paid.', 400)
  const paidOn = parseDay(input.paidOn, 'The payment date')
  const currency = text(input.currency, 3).toUpperCase() || await getStoreCurrency()
  if (!/^[A-Z]{3}$/.test(currency)) throw userError('Unknown currency.', 400)
  const billId = optional(input.billId, 40)
  const clientRef = clientRefOf(input.clientRef)

  return db.$transaction(async tx => {
    if (clientRef) {
      const same = await tx.supplierPayment.findUnique({ where: { clientRef } })
      if (same) return same
    }
    await lockSupplier(tx, who.key)
    if (billId) {
      const bill = await tx.supplierBill.findUnique({ where: { id: billId }, select: { supplierKey: true, currency: true, voidedAt: true } })
      if (!bill || bill.supplierKey !== who.key) throw userError('That bill is not one of this supplier\'s.', 400)
      if (bill.currency !== currency) throw userError(`That bill is in ${bill.currency}.`, 400)
      if (bill.voidedAt) throw userError('That bill was voided.', 409)
    }
    const { bills, payments } = await ledger(tx, who.key, currency)
    const { bills: states } = allocate(bills, payments)
    const owed = [...states.values()].reduce((n, s) => n + s.open, 0)
    if (amount > owed && input.payAhead !== true) {
      throw userError(owed > 0 ? `That is more than the ${(owed / 100).toFixed(2)} ${currency} owed. Tick "Paying ahead" to record it anyway.` : `Nothing is owed to ${who.name} in ${currency}. Tick "Paying ahead" to record a deposit.`, 409, 'MORE_THAN_OWED')
    }
    // Above the owner's limit this needs a manager's approval first (lib/approvals.ts; the database checks it too).
    await approvalGate(tx, actor, { kind: 'supplier_payment', entityId: who.key, amount, summary: `Pay ${(amount / 100).toFixed(2)} ${currency} to ${who.name}` })
    const number = await nextNumber(tx, 'supplierPayment', 'PAY')
    const payment = await tx.supplierPayment.create({
      data: { number, supplierName: who.name, supplierKey: who.key, billId, amount, currency, method, paidOn, reference: optional(input.reference, 60), notes: optional(input.notes, 500), createdById: actor.id, clientRef },
    })
    await log(tx, actor.id, 'payables.payment_recorded', 'SupplierPayment', payment.id, { number, supplier: who.name, amount, currency, method, billId, payAhead: amount > owed })
    return payment
  })
}

function reasonOf(value: unknown) {
  const reason = text(value, 200)
  if (reason.length < 3) throw userError('Say why it is being voided.', 400)
  return reason
}

// A wrong bill: it stops counting but stays on the statement. Payments that named it then pay the supplier's other
// bills (or become credit): the money really was paid.
export async function voidBill(actor: Actor, id: string, rawReason: unknown) {
  const reason = reasonOf(rawReason)
  return db.$transaction(async tx => {
    const found = await tx.supplierBill.findUnique({ where: { id }, select: { supplierKey: true } })
    if (!found) throw userError('Bill not found.', 404)
    await lockSupplier(tx, found.supplierKey)
    // The database refuses this too (SupplierBill_returns_block_void): this says it in plain words first.
    if (await tx.supplierReturn.count({ where: { billId: id } })) throw userError('Goods were returned from this bill, so it cannot be voided. Record a new bill for any difference instead.', 409)
    const done = await tx.supplierBill.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actor.id, voidReason: reason } })
    if (done.count !== 1) throw userError('This bill was already voided.', 409)
    const bill = await tx.supplierBill.findUniqueOrThrow({ where: { id } })
    await log(tx, actor.id, 'payables.bill_voided', 'SupplierBill', id, { number: bill.number, supplier: bill.supplierName, total: bill.total, currency: bill.currency, reason })
    return bill
  })
}

export async function voidPayment(actor: Actor, id: string, rawReason: unknown) {
  const reason = reasonOf(rawReason)
  return db.$transaction(async tx => {
    const found = await tx.supplierPayment.findUnique({ where: { id }, select: { supplierKey: true, method: true } })
    if (!found) throw userError('Payment not found.', 404)
    if (found.method === 'RETURN') throw userError('This is the credit from a return of goods, and it stays with the return. Record a new bill for any difference instead.', 409)
    await lockSupplier(tx, found.supplierKey)
    const done = await tx.supplierPayment.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actor.id, voidReason: reason } })
    if (done.count !== 1) throw userError('This payment was already voided.', 409)
    const payment = await tx.supplierPayment.findUniqueOrThrow({ where: { id } })
    await log(tx, actor.id, 'payables.payment_voided', 'SupplierPayment', id, { number: payment.number, supplier: payment.supplierName, amount: payment.amount, currency: payment.currency, reason })
    return payment
  })
}

// Everything, for the Payables page and its numbers.
export async function loadPayables() {
  const [bills, payments] = await Promise.all([
    db.supplierBill.findMany({ select: billSelect, orderBy: { issuedOn: 'desc' } }),
    db.supplierPayment.findMany({ select: paymentSelect, orderBy: { paidOn: 'desc' } }),
  ])
  return { bills: bills as BillRow[], payments: payments as PaymentRow[] }
}

export async function loadSupplierLedger(key: string) {
  return ledger(db as unknown as Tx, key)
}

export async function saveTerms(actor: Actor, input: { default?: unknown; suppliers?: unknown; billOnReceipt?: unknown }) {
  const current = readTerms((await db.setting.findUnique({ where: { key: TERMS_KEY }, select: { value: true } }))?.value)
  // The screen sends every supplier's terms: the list it sends replaces the saved one (a cleared box goes back to the usual terms).
  const next = readTerms(JSON.stringify({ default: input.default ?? current.default, suppliers: input.suppliers && typeof input.suppliers === 'object' ? input.suppliers : current.suppliers }))
  await db.$transaction(async tx => {
    await tx.setting.upsert({ where: { key: TERMS_KEY }, create: { key: TERMS_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } })
    if (typeof input.billOnReceipt === 'boolean') {
      const v = input.billOnReceipt ? 'true' : 'false'
      await tx.setting.upsert({ where: { key: AUTO_BILL_KEY }, create: { key: AUTO_BILL_KEY, value: v }, update: { value: v } })
    }
    await log(tx, actor.id, 'payables.settings_saved', 'Setting', TERMS_KEY, { terms: next, billOnReceipt: input.billOnReceipt })
  })
  return next
}
