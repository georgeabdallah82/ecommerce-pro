import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { lockCustomer } from '@/lib/pos-balances'
import { accountBalance, receivePayment } from '@/lib/pos-accounts'
import { nextNumber, parseDay } from '@/lib/payables-server'
import { sendCustomerReminderEmail } from '@/lib/email'
import { currentRate } from '@/lib/pos-fx'
import { centsOfLbp } from '@/lib/lbp-invoice'
import { MAX_LBP } from '@/lib/pos-math'
import { ADMIN_PAYMENT_METHODS, DAY, MAX_INVOICE_TOTAL, MAX_TERMS_DAYS, openItems, reminderLines, sumBuckets, termsOf, utcDay, vatFor, whatsappLink, type EntryRow, type InvoiceRow } from '@/lib/receivables'

// Customer invoices and receivables, the database side (docs/erp-receivables-2026-12.md). Every write:
// - runs in one transaction that first locks the customer (the same lock the till takes for a sale on account), so a
//   till sale, a payment and an invoice for the same customer are taken one after the other;
// - is recorded in the activity log inside that same transaction;
// - can carry a clientRef, so a retried save makes one invoice, not two.
// The database refuses deleting an invoice or changing its money (migration erp_receivables).

type Tx = Prisma.TransactionClient
type Actor = { id: string }

const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null
const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }
const money = (c: number) => `$${(c / 100).toFixed(2)}`

const log = (tx: Tx, actorId: string | null, action: string, entity: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity, entityId, metadataJson: JSON.stringify(metadata) } })

async function customer(client: Tx | typeof db, userId: unknown) {
  const id = text(userId, 64)
  const user = id ? await client.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true, name: true, email: true, phone: true } }) : null
  if (!user) throw userError('That customer account is not available.', 404)
  return user
}

const entrySelect = { id: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } as const
const invoiceSelect = { id: true, number: true, dueOn: true, voidedAt: true } as const

// ---------------------------------------------------------------- reading

// Everyone who owes, or has an account: what they owe, how much is overdue and by how long, their terms.
export async function loadReceivables(now = new Date()) {
  const currency = await getStoreCurrency()
  const [accounts, entries, invoices, reminders] = await Promise.all([
    db.customerAccount.findMany({ select: { userId: true, creditLimit: true, termsDays: true } }),
    db.customerAccountEntry.findMany({ select: { ...entrySelect, userId: true } }),
    db.customerInvoice.findMany({ select: { ...invoiceSelect, userId: true } }),
    db.auditLog.findMany({ where: { action: { in: ['receivables.reminder_sent', 'receivables.reminder_whatsapp'] }, createdAt: { gte: new Date(now.getTime() - 90 * DAY) } }, select: { entityId: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
  ])
  const ids = [...new Set([...accounts.map(a => a.userId), ...entries.map(e => e.userId)])]
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, phone: true } }) : []
  const group = <T extends { userId: string }>(rows: T[]) => { const m = new Map<string, T[]>(); for (const r of rows) { const l = m.get(r.userId) ?? []; l.push(r); m.set(r.userId, l) } return m }
  const byEntries = group(entries), byInvoices = group(invoices)
  const lastReminder = new Map<string, string>()
  for (const r of reminders) if (r.entityId && !lastReminder.has(r.entityId)) lastReminder.set(r.entityId, r.createdAt.toISOString())
  const rows = ids.map(id => {
    const u = users.find(x => x.id === id), a = accounts.find(x => x.userId === id)
    const termsDays = termsOf(a?.termsDays ?? 30)
    const r = openItems(byEntries.get(id) ?? [], byInvoices.get(id) ?? [], termsDays, now)
    const list = byEntries.get(id) ?? []
    const lastPayment = list.filter(e => e.type === 'PAYMENT').sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0]
    return {
      userId: id, name: u?.name?.trim() || u?.email || 'Unknown', email: u?.email ?? '', phone: u?.phone ?? null,
      termsDays, limit: a?.creditLimit ?? 0, owed: r.owed, credit: r.credit, overdue: r.overdue, buckets: r.buckets, oldestDue: r.oldestDue,
      maxOverdueDays: r.maxOverdueDays, openInvoices: (byInvoices.get(id) ?? []).filter(i => !i.voidedAt).length,
      lastPayment: lastPayment ? lastPayment.createdAt.toISOString() : null, lastReminder: lastReminder.get(id) ?? null,
    }
  }).sort((x, y) => y.overdue - x.overdue || y.owed - x.owed || x.name.localeCompare(y.name))
  const owing = rows.filter(r => r.owed > 0)
  return {
    currency, rows,
    totals: { owed: owing.reduce((n, r) => n + r.owed, 0), overdue: owing.reduce((n, r) => n + r.overdue, 0), customers: owing.length, overdueCustomers: owing.filter(r => r.overdue > 0).length, buckets: sumBuckets(owing.map(r => r.buckets)) },
  }
}

// One customer: every open charge with its due date, every invoice with its lines, every entry with the balance
// after it, and a reminder ready to send.
export async function customerStatement(userId: unknown, now = new Date()) {
  const user = await customer(db, userId)
  const [account, entries, invoices, identity, currency, reminder] = await Promise.all([
    db.customerAccount.findUnique({ where: { userId: user.id } }),
    db.customerAccountEntry.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    db.customerInvoice.findMany({ where: { userId: user.id }, include: { lines: true }, orderBy: [{ issuedOn: 'desc' }, { number: 'desc' }] }),
    getStoreIdentity(),
    getStoreCurrency(),
    db.auditLog.findFirst({ where: { action: { in: ['receivables.reminder_sent', 'receivables.reminder_whatsapp'] }, entityId: user.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ])
  const termsDays = termsOf(account?.termsDays ?? 30)
  const r = openItems(entries, invoices, termsDays, now)
  const orderIds = [...new Set(entries.map(e => e.orderId).filter(Boolean) as string[])]
  const orders = orderIds.length ? await db.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true } }) : []
  const orderNo = new Map(orders.map(o => [o.id, o.orderNumber]))
  const invNo = new Map(invoices.map(i => [i.id, i.number]))
  let running = 0
  const ledger = entries.map(e => {
    running += e.amount
    return { id: e.id, at: e.createdAt.toISOString(), type: e.type, amount: e.amount, balance: running, method: e.method, note: e.note, orderNumber: e.orderId ? orderNo.get(e.orderId) ?? null : null, invoiceNumber: e.invoiceId ? invNo.get(e.invoiceId) ?? null : null }
  }).reverse()
  const lines = reminderLines({ name: user.name || '', shop: identity.name, currency, owed: r.owed, overdue: r.overdue, oldestDue: r.oldestDue })
  return {
    currency, shop: identity.name,
    customer: { id: user.id, name: user.name?.trim() || user.email, email: user.email, phone: user.phone },
    account: { termsDays, limit: account?.creditLimit ?? 0, balance: running },
    owed: r.owed, credit: r.credit, overdue: r.overdue, buckets: r.buckets, oldestDue: r.oldestDue, maxOverdueDays: r.maxOverdueDays,
    open: r.items.map(i => ({ ...i, orderNumber: i.orderId ? orderNo.get(i.orderId) ?? null : null })),
    invoices: invoices.map(i => ({ id: i.id, number: i.number, total: i.total, lbpRate: i.lbpRate, issuedOn: i.issuedOn.toISOString(), dueOn: i.dueOn.toISOString(), reference: i.reference, notes: i.notes, voidedAt: i.voidedAt?.toISOString() ?? null, voidReason: i.voidReason, open: r.allItems.find(x => x.invoiceId === i.id)?.open ?? 0, lines: i.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })) })),
    ledger,
    reminder: { text: lines.join('\n'), whatsapp: r.owed > 0 ? whatsappLink(user.phone, lines.join('\n'), identity.country) : null, canEmail: !!user.email && user.email.includes('@') && !/@phone\.invalid$/i.test(user.email), lastSent: reminder?.createdAt.toISOString() ?? null },
  }
}

// ---------------------------------------------------------------- writing

export type InvoiceInput = { userId?: unknown; issuedOn?: unknown; dueOn?: unknown; reference?: unknown; notes?: unknown; clientRef?: unknown; lines?: unknown; vatPercent?: unknown; inLbp?: unknown; lbpRate?: unknown }

// An invoice in pounds (docs/lbp-invoices-2026-12.md) takes the rate in force now. The screen sends the rate it showed,
// so a rate changed meanwhile is never applied without the person seeing it.
export async function lbpRateFor(inLbp: unknown, shown: unknown, client: any = db): Promise<number | null> {
  if (inLbp !== true) return null
  const r = await currentRate(client)
  if (!r) throw userError('No exchange rate is set yet (POS > Exchange rate), so an invoice cannot be in pounds.', 409)
  if (shown !== undefined && shown !== null && Math.round(Number(shown)) !== r.lbpPerUsd) throw userError(`The exchange rate is now ${r.lbpPerUsd.toLocaleString('en-US')} LBP per dollar. Check the amounts and save again.`, 409, 'RATE_CHANGED')
  return r.lbpPerUsd
}

// The lines' total with VAT added (docs/vat-summary-2026-12.md): what the customer owes.
export function withVat(checked: CheckedLines, vatPercent: unknown) {
  const vat = vatFor(checked.total, vatPercent)
  const total = checked.total + vat.vatAmount
  if (total > MAX_INVOICE_TOTAL) throw userError(`The total must be at most ${money(MAX_INVOICE_TOTAL)}.`, 400)
  return { lines: checked.lines, total, ...vat }
}

// Invoice (or quote) lines as typed: at least one, at most 200, each with a description, a whole quantity and a price.
export function checkLines(raw: unknown, what = 'An invoice') {
  const rawLines = Array.isArray(raw) ? raw.slice(0, 201) : []
  if (!rawLines.length) throw userError('Add at least one line.', 400)
  if (rawLines.length > 200) throw userError(`${what} can have up to 200 lines.`, 400)
  const lines = rawLines.map((l: any, i: number) => {
    const description = text(l?.description, 200)
    if (!description) throw userError(`Line ${i + 1} needs a description.`, 400)
    const quantity = Number(l?.quantity ?? 1)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) throw userError(`Line ${i + 1}: the quantity must be a whole number from 1.`, 400)
    const unitPrice = Number(l?.unitPrice)
    if (!Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > MAX_INVOICE_TOTAL) throw userError(`Line ${i + 1}: enter the price.`, 400)
    return { description, quantity, unitPrice, total: quantity * unitPrice, productId: optional(l?.productId, 40) }
  })
  const total = lines.reduce((n, l) => n + l.total, 0)
  if (total < 1 || total > MAX_INVOICE_TOTAL) throw userError(`The total must be more than 0 and at most ${money(MAX_INVOICE_TOTAL)}.`, 400)
  return { lines, total }
}
export type CheckedLines = ReturnType<typeof checkLines>

// An invoice for a sale made outside the till (wholesale, an order by phone): the customer owes it from today.
export async function createInvoice(actor: Actor, input: InvoiceInput) {
  const user = await customer(db, input.userId)
  const issuedOn = parseDay(input.issuedOn, 'The invoice date')
  const checked = withVat(checkLines(input.lines), input.vatPercent)
  const currency = await getStoreCurrency()
  const clientRef = clientRefOf(input.clientRef)
  const lbpRate = await lbpRateFor(input.inLbp, input.lbpRate)
  return db.$transaction(tx => writeInvoice(tx, actor, { userId: user.id, issuedOn, dueOn: input.dueOn, reference: input.reference, notes: input.notes, clientRef, currency, lbpRate, ...checked }))
}

// The write itself, inside the caller's transaction (a quote accepted turns into an invoice in the same one,
// lib/quotes-server.ts). from: what it came from, for the activity log.
export async function writeInvoice(tx: Tx, actor: { id: string | null }, p: { userId: string; issuedOn: Date; dueOn?: unknown; reference?: unknown; notes?: unknown; clientRef: string | null; currency: string; lines: CheckedLines['lines']; total: number; vatBps?: number; vatAmount?: number; lbpRate?: number | null; from?: Record<string, unknown> }) {
  if (p.clientRef) {
    const same = await tx.customerInvoice.findUnique({ where: { clientRef: p.clientRef }, include: { lines: true } })
    if (same) { if (same.userId !== p.userId) throw userError('This invoice has already been saved for another customer. Start again.', 409); return { invoice: same, overLimit: false, replay: true } }
  }
  await lockCustomer(tx, p.userId)
  const account = await tx.customerAccount.findUnique({ where: { userId: p.userId } })
  const termsDays = termsOf(account?.termsDays ?? 30)
  const dueOn = p.dueOn ? parseDay(p.dueOn, 'The due date', new Date(Date.now() + 3650 * DAY)) : new Date(utcDay(p.issuedOn) + termsDays * DAY)
  if (dueOn < p.issuedOn) throw userError('The due date cannot be before the invoice date.', 400)
  const balance = await accountBalance(tx, p.userId)
  const number = await nextNumber(tx, 'customerInvoice', 'INV')
  const invoice = await tx.customerInvoice.create({
    data: { number, userId: p.userId, currency: p.currency, total: p.total, vatBps: p.vatBps ?? 0, vatAmount: p.vatAmount ?? 0, lbpRate: p.lbpRate ?? null, issuedOn: p.issuedOn, dueOn, reference: optional(p.reference, 60), notes: optional(p.notes, 500), createdById: actor.id, clientRef: p.clientRef, lines: { create: p.lines } },
    include: { lines: true },
  })
  await tx.customerAccountEntry.create({ data: { userId: p.userId, type: 'CHARGE', amount: p.total, currency: p.currency, invoiceId: invoice.id, actorId: actor.id, note: `Invoice ${number}`, clientRef: `inv:${invoice.id}` } })
  await log(tx, actor.id, 'receivables.invoice_created', 'CustomerInvoice', invoice.id, { number, userId: p.userId, total: p.total, vat: p.vatAmount ?? 0, lbpRate: p.lbpRate ?? null, currency: p.currency, dueOn: dueOn.toISOString().slice(0, 10), ...p.from })
  // A limit is for the till; an invoice is a deliberate choice by the owner or an admin, so it is saved and flagged.
  const limit = account?.creditLimit ?? 0
  return { invoice, overLimit: limit > 0 && balance + p.total > limit, replay: false }
}

// A wrong invoice: voided with a reason, once. What it added to the account is taken back off. One the customer has
// already paid towards (in part or in full) cannot be voided: record a correction or a refund instead.
export async function voidInvoice(actor: Actor, id: unknown, reason: unknown) {
  const why = text(reason, 300)
  if (why.length < 3) throw userError('Say why the invoice is voided.', 400)
  const invoiceId = text(id, 40)
  return db.$transaction(async tx => {
    const found = await tx.customerInvoice.findUnique({ where: { id: invoiceId } })
    if (!found) throw userError('Invoice not found.', 404)
    await lockCustomer(tx, found.userId)
    const invoice = await tx.customerInvoice.findUnique({ where: { id: invoiceId } })
    if (!invoice || invoice.voidedAt) throw userError('This invoice was already voided.', 409)
    const [entries, invoices, account] = await Promise.all([
      tx.customerAccountEntry.findMany({ where: { userId: invoice.userId }, select: entrySelect }),
      tx.customerInvoice.findMany({ where: { userId: invoice.userId }, select: invoiceSelect }),
      tx.customerAccount.findUnique({ where: { userId: invoice.userId }, select: { termsDays: true } }),
    ])
    // Credited already (docs/credit-notes-2026-12.md): the rest is credited too, not voided.
    if (await tx.creditNote.count({ where: { invoiceId: invoice.id } })) throw userError(`${invoice.number} has a credit note, so it cannot be voided. Credit the rest instead.`, 409, 'INVOICE_CREDITED')
    const item = openItems(entries as EntryRow[], invoices as InvoiceRow[], termsOf(account?.termsDays ?? 30)).allItems.find(i => i.invoiceId === invoice.id)
    if (item && item.open < invoice.total) throw userError(`The customer has already paid ${money(invoice.total - item.open)} towards ${invoice.number}, so it cannot be voided. Correct the account instead.`, 409, 'INVOICE_PAID')
    const voided = await tx.customerInvoice.update({ where: { id: invoice.id }, data: { voidedAt: new Date(), voidedById: actor.id, voidReason: why } })
    await tx.customerAccountEntry.create({ data: { userId: invoice.userId, type: 'ADJUSTMENT', amount: -invoice.total, currency: invoice.currency, invoiceId: invoice.id, actorId: actor.id, note: `Invoice ${invoice.number} voided: ${why}`, clientRef: `invvoid:${invoice.id}` } })
    await log(tx, actor.id, 'receivables.invoice_voided', 'CustomerInvoice', invoice.id, { number: invoice.number, userId: invoice.userId, total: invoice.total, reason: why })
    return voided
  })
}

// Money owed that the shop gives up on (the customer moved away, the business closed): it leaves the account and goes
// to Bad debts in the books. At most what is owed.
export async function writeOff(actor: Actor, userId: unknown, amount: unknown, reason: unknown) {
  const user = await customer(db, userId)
  const n = Number(amount)
  if (!Number.isInteger(n) || n < 1 || n > MAX_INVOICE_TOTAL) throw userError('Enter the amount to write off.', 400)
  const why = text(reason, 300)
  if (why.length < 3) throw userError('Say why this is written off.', 400)
  const currency = await getStoreCurrency()
  return db.$transaction(async tx => {
    await lockCustomer(tx, user.id)
    const owed = await accountBalance(tx, user.id)
    if (owed <= 0) throw userError('This customer owes nothing.', 409, 'NOTHING_OWED')
    if (n > owed) throw userError(`The customer owes ${money(owed)}. Write off that much or less.`, 409, 'MORE_THAN_OWED')
    const entry = await tx.customerAccountEntry.create({ data: { userId: user.id, type: 'WRITE_OFF', amount: -n, currency, actorId: actor.id, note: why } })
    await log(tx, actor.id, 'receivables.written_off', 'CustomerAccountEntry', entry.id, { userId: user.id, amount: n, owedBefore: owed, reason: why })
    return entry
  })
}

// A payment received outside the till (bank transfer, card, cash at the office): never into a register's drawer.
// Pounds received in the admin (docs/lbp-invoices-2026-12.md): for an invoice in pounds, at that invoice's own rate,
// so paying the pounds it shows pays it; otherwise at the rate in force now, which the screen sends back to confirm.
export async function recordLbpPayment(actor: Actor, input: { userId?: unknown; lbp?: unknown; invoiceId?: unknown; rate?: unknown; note?: unknown; clientRef?: unknown }) {
  const user = await customer(db, input.userId)
  const ref = String(input.clientRef ?? '').slice(0, 80)
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(ref)) throw userError('This payment has no reference. Start again.', 400)
  const existing = await db.customerAccountEntry.findUnique({ where: { clientRef: `pay:${ref}` } })
  if (existing) { if (existing.userId !== user.id) throw userError('Unknown payment.', 409); return { entry: existing, replay: true } }
  const lbp = Math.round(Number(String(input.lbp ?? '').replace(/[,\s]/g, '')))
  if (!Number.isSafeInteger(lbp) || lbp <= 0 || lbp > MAX_LBP) throw userError('Enter the pounds received.', 400)
  const invoiceId = String(input.invoiceId ?? '').slice(0, 40) || null
  let rate: number
  if (invoiceId) {
    const inv = await db.customerInvoice.findFirst({ where: { id: invoiceId, userId: user.id }, select: { lbpRate: true, voidedAt: true } })
    if (!inv || inv.voidedAt) throw userError('That invoice is not open for this customer.', 404)
    if (!inv.lbpRate) throw userError('That invoice is not in pounds.', 400)
    rate = inv.lbpRate
  } else {
    const r = await currentRate()
    if (!r) throw userError('No exchange rate is set yet (POS > Exchange rate), so pounds cannot be taken.', 409)
    if (Math.round(Number(input.rate)) !== r.lbpPerUsd) throw userError(`The exchange rate is now ${r.lbpPerUsd.toLocaleString('en-US')} LBP per dollar. Check the amount and try again.`, 409, 'RATE_CHANGED')
    rate = r.lbpPerUsd
  }
  const amount = centsOfLbp(lbp, rate)
  if (amount < 1) throw userError('That is less than one cent.', 400)
  const note = text(input.note, 300) || `Paid in pounds, ${lbp.toLocaleString('en-US')} LBP at ${rate.toLocaleString('en-US')}`
  const currency = await getStoreCurrency()
  try {
    const entry = await db.$transaction(async tx => {
      await lockCustomer(tx, user.id)
      const owed = await accountBalance(tx, user.id)
      if (owed <= 0) throw userError('This customer owes nothing.', 409)
      if (amount > owed) throw userError(`That is ${(amount / 100).toFixed(2)} ${currency}, more than the ${(owed / 100).toFixed(2)} ${currency} the customer owes.`, 409)
      const e = await tx.customerAccountEntry.create({ data: { userId: user.id, type: 'PAYMENT', amount: -amount, currency, method: 'CASH_LBP', lbp, rate, invoiceId, actorId: actor.id, note, clientRef: `pay:${ref}` } })
      await log(tx, actor.id, 'receivables.payment_recorded', 'CustomerAccountEntry', e.id, { userId: user.id, method: 'CASH_LBP', amount, lbp, rate, invoiceId })
      return e
    })
    return { entry, replay: false }
  } catch (e) {
    if ((e as { code?: string })?.code === 'P2002') { const again = await db.customerAccountEntry.findUnique({ where: { clientRef: `pay:${ref}` } }); if (again) return { entry: again, replay: true } }
    throw e
  }
}

export async function recordCustomerPayment(actor: Actor, input: { userId?: unknown; amount?: unknown; method?: unknown; note?: unknown; clientRef?: unknown; lbp?: unknown; invoiceId?: unknown; rate?: unknown }) {
  if (input.method === 'CASH_LBP') return recordLbpPayment(actor, input)
  if (!(ADMIN_PAYMENT_METHODS as readonly string[]).includes(String(input.method))) throw userError('Choose how the customer paid.', 400)
  const { entry, replay } = await receivePayment({ userId: input.userId, amount: input.amount, method: input.method, note: input.note, clientRef: input.clientRef }, { actorId: actor.id })
  if (!replay) await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.payment_recorded', entity: 'CustomerAccountEntry', entityId: entry.id, metadataJson: JSON.stringify({ userId: entry.userId, method: entry.method, amount: -entry.amount }) } })
  return { entry, replay }
}

// How long the customer has to pay; applies to sales on account and new invoices from now on (an invoice keeps the
// due date it was given).
export async function saveTermsDays(actor: Actor, userId: unknown, days: unknown) {
  const user = await customer(db, userId)
  const n = Number(days)
  if (!Number.isInteger(n) || n < 0 || n > MAX_TERMS_DAYS) throw userError(`Payment terms are 0 (on receipt) to ${MAX_TERMS_DAYS} days.`, 400)
  return db.$transaction(async tx => {
    const before = await tx.customerAccount.findUnique({ where: { userId: user.id }, select: { termsDays: true } })
    const saved = await tx.customerAccount.upsert({ where: { userId: user.id }, create: { userId: user.id, termsDays: n, updatedById: actor.id }, update: { termsDays: n, updatedById: actor.id } })
    await log(tx, actor.id, 'receivables.terms_set', 'CustomerAccount', user.id, { from: before?.termsDays ?? null, to: n })
    return saved
  })
}

// A reminder by email. At most one a day per customer, so a double tap or an eager hand doesn't flood them.
export async function sendReminder(actor: Actor, userId: unknown, now = new Date()) {
  const statement = await customerStatement(userId, now)
  if (statement.owed <= 0) throw userError('This customer owes nothing.', 409, 'NOTHING_OWED')
  if (!statement.reminder.canEmail) throw userError('This customer has no email address. Send the reminder on WhatsApp instead.', 409, 'NO_EMAIL')
  const id = statement.customer.id
  // The day's slot is taken in the database first: two taps at once send one email.
  const claimed = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reminder:${id}`}))`
    const recent = await tx.auditLog.findFirst({ where: { action: 'receivables.reminder_sent', entityId: id, createdAt: { gte: new Date(now.getTime() - 20 * 3_600_000) } }, select: { id: true } })
    if (recent) return false
    await log(tx, actor.id, 'receivables.reminder_sent', 'User', id, { owed: statement.owed, overdue: statement.overdue, channel: 'email' })
    return true
  })
  if (!claimed) throw userError('A reminder was already sent to this customer today.', 429, 'REMINDED_TODAY')
  const result = await sendCustomerReminderEmail(statement.customer.email, { shop: statement.shop, lines: statement.reminder.text.split('\n'), subject: `Your account with ${statement.shop}` })
  return { sent: result.sent, skipped: result.skipped }
}

// Logged when a staff member opens the WhatsApp reminder (it is sent from their phone, so the shop can't see it go).
export async function noteWhatsappReminder(actor: Actor, userId: unknown) {
  const user = await customer(db, userId)
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.reminder_whatsapp', entity: 'User', entityId: user.id, metadataJson: JSON.stringify({ channel: 'whatsapp' }) } })
}
