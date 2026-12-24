import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { nextNumber, parseDay } from '@/lib/payables-server'
import { checkLines, withVat, writeInvoice } from '@/lib/receivables-server'
import { isValidQuoteViewToken } from '@/lib/invoice-access'
import { DAY, utcDay } from '@/lib/receivables'
import { quoteState } from '@/lib/quote-doc'

// Quotes (docs/customer-quotes-2026-12.md): a price offered to a customer, sent by a private link. The customer accepts
// or declines it from the link; staff can also turn it into an invoice or cancel it.
// - Accepting makes the invoice in the same transaction that marks the quote accepted, under a lock on the quote, so
//   two presses (or the customer and staff at once) make one invoice. The invoice is dated the day it is accepted and
//   is due by the customer's terms; its clientRef is quote:<id>.
// - The customer can accept only an open quote within its dates. Staff can turn an expired one into an invoice.
// - A quote owes nothing and posts nothing to the books. Nothing is deleted; the database keeps the rules.

type Tx = Prisma.TransactionClient
type Actor = { id: string }
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null
const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }
export const DEFAULT_QUOTE_DAYS = 14
const log = (tx: Tx, actorId: string | null, action: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity: 'CustomerQuote', entityId, metadataJson: JSON.stringify(metadata) } })
const lockQuote = (tx: Tx, id: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quote:${id}`}))`

export async function createQuote(actor: Actor, input: { userId?: unknown; issuedOn?: unknown; validUntil?: unknown; reference?: unknown; notes?: unknown; clientRef?: unknown; lines?: unknown; vatPercent?: unknown }) {
  const id = text(input.userId, 64)
  const user = id ? await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } }) : null
  if (!user) throw userError('That customer account is not available.', 404)
  const issuedOn = parseDay(input.issuedOn, 'The quote date')
  const validUntil = input.validUntil ? parseDay(input.validUntil, 'The last day', new Date(Date.now() + 366 * DAY)) : new Date(utcDay(issuedOn) + DEFAULT_QUOTE_DAYS * DAY)
  if (validUntil < issuedOn) throw userError('The last day cannot be before the quote date.', 400)
  const { lines, total, vatBps, vatAmount } = withVat(checkLines(input.lines, 'A quote'), input.vatPercent)
  const currency = await getStoreCurrency()
  const clientRef = clientRefOf(input.clientRef)
  return db.$transaction(async tx => {
    if (clientRef) {
      const same = await tx.customerQuote.findUnique({ where: { clientRef }, include: { lines: true } })
      if (same) { if (same.userId !== user.id) throw userError('This quote has already been saved for another customer. Start again.', 409); return same }
    }
    const number = await nextNumber(tx, 'customerQuote', 'Q')
    const quote = await tx.customerQuote.create({ data: { number, userId: user.id, currency, total, vatBps, vatAmount, issuedOn, validUntil, reference: optional(input.reference, 60), notes: optional(input.notes, 500), createdById: actor.id, clientRef, lines: { create: lines } }, include: { lines: true } })
    await log(tx, actor.id, 'receivables.quote_created', quote.id, { number, userId: user.id, total, currency, validUntil: validUntil.toISOString().slice(0, 10) })
    return quote
  })
}

// Accept: the invoice is made and the quote marked accepted together. by: the staff member, or null for the customer
// (from the link). Accepting an accepted quote again answers the same invoice.
export async function acceptQuote(id: unknown, by: Actor | null, now = new Date()) {
  const quoteId = text(id, 40)
  return db.$transaction(async tx => {
    await lockQuote(tx, quoteId)
    const quote = await tx.customerQuote.findUnique({ where: { id: quoteId }, include: { lines: true } })
    if (!quote) throw userError('Quote not found.', 404)
    if (quote.status === 'ACCEPTED' && quote.invoiceId) {
      const invoice = await tx.customerInvoice.findUnique({ where: { id: quote.invoiceId } })
      return { quote, invoice: invoice!, replay: true }
    }
    const state = quoteState(quote, now)
    if (state === 'declined') throw userError('This quote was declined.', 409, 'QUOTE_DECLINED')
    if (state === 'cancelled') throw userError('This quote was cancelled.', 409, 'QUOTE_CANCELLED')
    if (state === 'expired' && !by) throw userError('This quote has expired. Please contact us for a new one.', 409, 'QUOTE_EXPIRED')
    const issuedOn = new Date(utcDay(now))
    const { invoice } = await writeInvoice(tx, { id: by?.id ?? quote.createdById ?? null }, {
      userId: quote.userId, issuedOn, reference: quote.reference ?? quote.number, notes: quote.notes, clientRef: `quote:${quote.id}`, currency: quote.currency,
      lines: quote.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total, productId: l.productId })), total: quote.total, vatBps: quote.vatBps, vatAmount: quote.vatAmount,
      from: { quote: quote.number, acceptedBy: by ? 'staff' : 'customer' },
    })
    const saved = await tx.customerQuote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED', invoiceId: invoice.id, respondedAt: now, respondedById: by?.id ?? null } })
    await log(tx, by?.id ?? null, 'receivables.quote_accepted', quote.id, { number: quote.number, invoice: invoice.number, by: by ? 'staff' : 'customer', expired: state === 'expired' })
    return { quote: saved, invoice, replay: false }
  })
}

// The customer says no (from the link), with an optional reason.
export async function declineQuote(id: unknown, reason: unknown, now = new Date()) {
  const quoteId = text(id, 40)
  return db.$transaction(async tx => {
    await lockQuote(tx, quoteId)
    const quote = await tx.customerQuote.findUnique({ where: { id: quoteId } })
    if (!quote) throw userError('Quote not found.', 404)
    if (quote.status === 'DECLINED') return quote
    if (quoteState(quote, now) !== 'open') throw userError('This quote can no longer be answered.', 409, 'QUOTE_CLOSED')
    const why = optional(reason, 300)
    const saved = await tx.customerQuote.update({ where: { id: quote.id }, data: { status: 'DECLINED', declineReason: why, respondedAt: now } })
    await log(tx, null, 'receivables.quote_declined', quote.id, { number: quote.number, reason: why })
    return saved
  })
}

// Staff take an open (or expired) quote back.
export async function cancelQuote(actor: Actor, id: unknown, reason: unknown) {
  const quoteId = text(id, 40)
  const why = text(reason, 300)
  if (why.length < 3) throw userError('Say why the quote is cancelled.', 400)
  return db.$transaction(async tx => {
    await lockQuote(tx, quoteId)
    const quote = await tx.customerQuote.findUnique({ where: { id: quoteId } })
    if (!quote) throw userError('Quote not found.', 404)
    if (quote.status !== 'OPEN') throw userError('Only a quote that hasn\'t been answered can be cancelled.', 409, 'QUOTE_CLOSED')
    const saved = await tx.customerQuote.update({ where: { id: quote.id }, data: { status: 'CANCELLED', declineReason: why, respondedAt: new Date(), respondedById: actor.id } })
    await log(tx, actor.id, 'receivables.quote_cancelled', quote.id, { number: quote.number, reason: why })
    return saved
  })
}

// The quote behind a customer's link, or null when the code is wrong.
export async function quoteForLink(id: string, token: string) {
  const quote = await db.customerQuote.findUnique({ where: { id: String(id || '').slice(0, 40) } })
  return quote && isValidQuoteViewToken(quote.id, token, quote.linkVersion) ? quote : null
}

// Every quote, newest first, for Customer accounts > Quotes.
export async function listQuotes(now = new Date()) {
  const quotes = await db.customerQuote.findMany({ orderBy: [{ issuedOn: 'desc' }, { number: 'desc' }], take: 500 })
  const ids = [...new Set(quotes.map(q => q.userId))]
  const [users, invoices] = await Promise.all([
    ids.length ? db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [],
    db.customerInvoice.findMany({ where: { id: { in: quotes.map(q => q.invoiceId).filter(Boolean) as string[] } }, select: { id: true, number: true } }),
  ])
  return quotes.map(q => {
    const u = users.find(x => x.id === q.userId)
    return { id: q.id, number: q.number, userId: q.userId, customer: u?.name?.trim() || u?.email || 'Unknown', total: q.total, currency: q.currency, issuedOn: q.issuedOn.toISOString(), validUntil: q.validUntil.toISOString(), state: quoteState(q, now), invoice: invoices.find(i => i.id === q.invoiceId) ?? null }
  })
}
