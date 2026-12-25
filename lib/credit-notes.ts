import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockCustomer } from '@/lib/pos-balances'
import { accountBalance } from '@/lib/pos-accounts'
import { nextNumber } from '@/lib/payables-server'
import { checkLines } from '@/lib/receivables-server'
import { utcDay } from '@/lib/receivables'
import { openOnInvoice } from '@/lib/invoice-online'

// Credit notes (docs/credit-notes-2026-12.md): part or all of an invoice taken back, with lines and a reason.
// - The invoice's VAT rate applies to the lines; the total (with VAT) is at most what is left to credit on the invoice
//   (its total less earlier credit notes). Not on a voided invoice (void it instead, while nothing is paid).
// - One CREDIT_NOTE entry, -total, for that invoice: it takes that much off what is owed on it first, then the oldest.
//   If more is credited than is owed, the customer has credit.
// - Money given back now (cash, bank transfer or card): a PAYOUT entry, at most the customer's credit after the note.
// - Numbered CN-00001, in one transaction under the customer's lock, logged. Never changed or deleted.

export const PAYOUT_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD'] as const
type Actor = { id: string }
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export async function creditableOn(invoiceId: string, client: typeof db = db) {
  const invoice = await client.customerInvoice.findUnique({ where: { id: invoiceId }, select: { total: true } })
  const credited = await client.creditNote.aggregate({ where: { invoiceId }, _sum: { total: true } })
  return Math.max(0, (invoice?.total ?? 0) - (credited._sum.total ?? 0))
}

export async function createCreditNote(actor: Actor, invoiceId: unknown, input: { lines?: unknown; reason?: unknown; payoutMethod?: unknown; payoutAmount?: unknown; clientRef?: unknown }) {
  const id = text(invoiceId, 40)
  const reason = text(input.reason, 300)
  if (reason.length < 3) throw userError('Say why the credit note is given.', 400)
  const checked = checkLines(input.lines, 'A credit note')
  const method = input.payoutMethod ? String(input.payoutMethod) : ''
  if (method && !(PAYOUT_METHODS as readonly string[]).includes(method)) throw userError('Choose how the money is given back.', 400)
  const clientRef = clientRefOf(input.clientRef)
  return db.$transaction(async tx => {
    if (clientRef) {
      const same = await tx.creditNote.findUnique({ where: { clientRef }, include: { lines: true } })
      if (same) { if (same.invoiceId !== id) throw userError('This credit note was already saved for another invoice. Start again.', 409); return { creditNote: same, replay: true } }
    }
    const invoice = await tx.customerInvoice.findUnique({ where: { id } })
    if (!invoice) throw userError('Invoice not found.', 404)
    if (invoice.voidedAt) throw userError('This invoice was voided; there is nothing to credit.', 409, 'INVOICE_VOIDED')
    await lockCustomer(tx, invoice.userId)
    const vatAmount = Math.round(checked.total * invoice.vatBps / 10000)
    const total = checked.total + vatAmount
    const left = await creditableOn(invoice.id, tx as unknown as typeof db)
    if (total > left) throw userError(`At most ${money(left, invoice.currency)} can still be credited on ${invoice.number}.`, 409, 'MORE_THAN_INVOICE')
    const owedBefore = await accountBalance(tx, invoice.userId)
    const dueBefore = await openOnInvoice(tx as unknown as typeof db, invoice)
    // Money back: at most the credit the customer has once this note is counted.
    const creditAfter = Math.max(0, total - owedBefore)
    const payoutAmount = method ? (input.payoutAmount === undefined || input.payoutAmount === null || input.payoutAmount === '' ? creditAfter : Number(input.payoutAmount)) : 0
    if (method && (!Number.isSafeInteger(payoutAmount) || payoutAmount < 1)) throw userError(creditAfter ? 'Enter the amount given back.' : 'The customer still owes money, so there is nothing to give back. Leave it as credit off what they owe.', 400, 'NOTHING_TO_PAY_OUT')
    if (payoutAmount > creditAfter) throw userError(`At most ${money(creditAfter, invoice.currency)} can be given back: the rest goes off what the customer owes.`, 409, 'MORE_THAN_CREDIT')
    const issuedOn = new Date(utcDay(new Date()))
    const number = await nextNumber(tx, 'creditNote', 'CN')
    const creditNote = await tx.creditNote.create({ data: {
      number, invoiceId: invoice.id, userId: invoice.userId, currency: invoice.currency, total, vatBps: invoice.vatBps, vatAmount, reason, issuedOn,
      payoutMethod: payoutAmount ? method : null, payoutAmount, createdById: actor.id, clientRef, lines: { create: checked.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })) },
    }, include: { lines: true } })
    await tx.customerAccountEntry.create({ data: { userId: invoice.userId, type: 'CREDIT_NOTE', amount: -total, currency: invoice.currency, invoiceId: invoice.id, actorId: actor.id, note: `Credit note ${number} on ${invoice.number}: ${reason}`, clientRef: `cn:${creditNote.id}` } })
    if (payoutAmount) await tx.customerAccountEntry.create({ data: { userId: invoice.userId, type: 'PAYOUT', amount: payoutAmount, currency: invoice.currency, method, actorId: actor.id, note: `Given back for credit note ${number}`, clientRef: `cnpay:${creditNote.id}` } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.credit_note_created', entity: 'CustomerInvoice', entityId: invoice.id, metadataJson: JSON.stringify({ number, invoice: invoice.number, total, vat: vatAmount, reason, dueBefore, owedBefore, payout: payoutAmount ? { method, amount: payoutAmount } : null }) } })
    return { creditNote, replay: false }
  })
}

export async function creditNotesFor(invoiceId: string) {
  const rows = await db.creditNote.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' } })
  return rows.map(c => ({ id: c.id, number: c.number, total: c.total, vatAmount: c.vatAmount, reason: c.reason, issuedOn: c.issuedOn.toISOString().slice(0, 10), payoutMethod: c.payoutMethod, payoutAmount: c.payoutAmount }))
}
