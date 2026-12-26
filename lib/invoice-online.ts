import { randomBytes } from 'node:crypto'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockCustomer } from '@/lib/pos-balances'
import { accountBalance } from '@/lib/pos-accounts'
import { openItems, termsOf, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { areebaMpgsPaymentProvider, getPaymentProvider, paymentReturnToken } from '@/lib/payments'
import { isValidInvoiceViewToken, linkState } from '@/lib/invoice-access'
import { sendEmail } from '@/lib/email'
import { armHourlyJobs } from '@/lib/hourly-jobs-storage'
import { runInBackground } from '@/lib/background'

// Customers pay an invoice by card from its private link (docs/invoice-online-payment-2026-12.md), and staff control
// that link.
// - One InvoicePayment per attempt, written before the gateway is asked for a session: any money the gateway takes
//   has a record to match. The gateway's order id is the attempt's own reference (INVPAY-...), never an order number.
// - Paid only when the gateway says it captured exactly the attempt's amount, in its currency (lib/payments.ts
//   verifyGatewayPayment), from the return link, the gateway's notification, the hourly check or a staff "Check".
// - Paid: one PAYMENT entry on the customer's account (method CARD), for that invoice, so it pays that invoice first
//   (lib/receivables.ts openItems), and the books post it as any card payment on an account (lib/accounting.ts).
//   A payment that lands after the invoice was paid another way or voided is still recorded: the customer then has
//   credit, and the activity log says so for staff to refund or keep.

export const INVOICE_PAYMENT_PREFIX = 'INVPAY-'
export const isInvoicePaymentRef = (ref: string) => /^INVPAY-[A-Z0-9]{12}$/.test(ref)
const newRef = () => `${INVOICE_PAYMENT_PREFIX}${randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, '').toUpperCase().padEnd(12, '0').slice(0, 12)}`
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const realEmail = (e: string | null | undefined) => (e && e.includes('@') && !/@phone\.invalid$/i.test(e) ? e : null)

type Client = typeof db

// What is still open on one invoice right now.
export async function openOnInvoice(client: Client, invoice: { id: string; userId: string; total: number; voidedAt: Date | null }) {
  if (invoice.voidedAt) return 0
  const [entries, invoices, account] = await Promise.all([
    client.customerAccountEntry.findMany({ where: { userId: invoice.userId }, select: { id: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    client.customerInvoice.findMany({ where: { userId: invoice.userId }, select: { id: true, number: true, dueOn: true, voidedAt: true } }),
    client.customerAccount.findUnique({ where: { userId: invoice.userId }, select: { termsDays: true } }),
  ])
  const item = openItems(entries as EntryRow[], invoices as InvoiceRow[], termsOf(account?.termsDays ?? 30)).allItems.find(i => i.invoiceId === invoice.id)
  return item?.open ?? invoice.total
}

// The invoice behind a customer's link, or null when the code is wrong. state says whether the link still opens.
export async function invoiceForLink(id: string, token: string, now = new Date()) {
  const invoiceId = String(id || '').slice(0, 40)
  const invoice = await db.customerInvoice.findUnique({ where: { id: invoiceId } })
  if (!invoice || !isValidInvoiceViewToken(invoice.id, token, invoice.linkVersion)) return null
  return { invoice, state: linkState(invoice, now) }
}

// Whether "Pay by card" is offered: a card gateway is set up, the link opens, the invoice isn't voided and is still owed.
export async function canPayOnline(invoice: { id: string; userId: string; total: number; voidedAt: Date | null }, due: number) {
  if (invoice.voidedAt || due <= 0) return false
  const provider = await getPaymentProvider().catch(() => null)
  return !!provider && provider.name === 'areeba_mpgs'
}

// "Pay by card": a new attempt for what is open on the invoice now, and the gateway's session for the secure page.
export async function startInvoiceCardPayment(id: string, token: string, siteUrl: string) {
  const found = await invoiceForLink(id, token)
  if (!found) throw userError('This invoice link is not valid.', 404)
  if (found.state !== 'on') throw userError('This invoice link is no longer active. Please contact us.', 410)
  const { invoice } = found
  if (invoice.voidedAt) throw userError('This invoice was cancelled; there is nothing to pay.', 409)
  const provider = await getPaymentProvider()
  if (provider.name !== 'areeba_mpgs') throw userError('Online payment is not available right now. Please contact us to pay this invoice.', 400)
  if (!siteUrl) throw userError('Online payment is not available right now. Please contact us to pay this invoice.', 400)
  // An earlier attempt may have gone through without the customer coming back: check those first, so a second card
  // payment isn't taken for the same money.
  const pending = await db.invoicePayment.findMany({ where: { invoiceId: invoice.id, status: 'pending', createdAt: { gte: new Date(Date.now() - 3 * 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 3, select: { gatewayRef: true } })
  for (const p of pending) await settleInvoicePayment(p.gatewayRef, 'start').catch(e => console.error('[invoice-pay] could not check an earlier attempt', e))

  const attempt = await db.$transaction(async tx => {
    await lockCustomer(tx, invoice.userId)
    const fresh = await tx.customerInvoice.findUnique({ where: { id: invoice.id } })
    if (!fresh || fresh.voidedAt) throw userError('This invoice was cancelled; there is nothing to pay.', 409)
    const due = await openOnInvoice(tx as unknown as Client, fresh)
    if (due <= 0) throw userError('This invoice is already paid. Thank you!', 409, 'ALREADY_PAID')
    return tx.invoicePayment.create({ data: { invoiceId: fresh.id, userId: fresh.userId, gatewayRef: newRef(), provider: provider.name, amount: due, currency: fresh.currency } })
  })
  const customer = await db.user.findUnique({ where: { id: invoice.userId }, select: { email: true } })
  const returnUrl = `${siteUrl}/api/payments/areeba/invoice-return?ref=${encodeURIComponent(attempt.gatewayRef)}&token=${encodeURIComponent(paymentReturnToken(attempt.gatewayRef))}`
  try {
    const session = await provider.createPayment({ orderId: attempt.gatewayRef, amount: attempt.amount, currency: attempt.currency, email: realEmail(customer?.email) ?? undefined, returnUrl })
    await db.invoicePayment.update({ where: { id: attempt.id }, data: { sessionId: session.externalId || null, successIndicator: session.clientCheckout?.successIndicator || null } })
    if (!session.clientCheckout) throw new Error('The gateway gave no secure payment page')
    // The hourly check (worker.ts) looks at it if neither the return nor the notification arrives.
    runInBackground(armHourlyJobs())
    return { amount: attempt.amount, currency: attempt.currency, checkout: { type: 'mpgs' as const, merchantId: session.clientCheckout.merchantId, sessionId: session.clientCheckout.sessionId, scriptUrl: session.clientCheckout.scriptUrl } }
  } catch (e) {
    // No session: the attempt can't be paid. With a session the record stays pending, so a payment on it is still matched.
    const withSession = await db.invoicePayment.findUnique({ where: { id: attempt.id }, select: { sessionId: true } })
    if (!withSession?.sessionId) await db.invoicePayment.update({ where: { id: attempt.id }, data: { status: 'failed' } }).catch(() => undefined)
    console.error('[invoice-pay] could not start a card payment', e)
    throw userError('Unable to start the payment right now. Please try again.', 502)
  }
}

export type SettleSource = 'return' | 'webhook' | 'hourly' | 'staff' | 'start'

// What the gateway says about one attempt, recorded. Returns the attempt as it now stands (null: no such attempt).
export async function settleInvoicePayment(ref: string, source: SettleSource) {
  if (!isInvoicePaymentRef(ref)) return null
  const p = await db.invoicePayment.findUnique({ where: { gatewayRef: ref } })
  if (!p) return null
  if (p.status === 'paid') return p
  const verdict = await areebaMpgsPaymentProvider.verifyPayment(ref, { amount: p.amount, currency: p.currency })
  if (verdict.status === 'paid') return recordPaid(p.id, source)
  if (verdict.status === 'failed' && p.status === 'pending') return db.invoicePayment.update({ where: { id: p.id }, data: { status: 'failed' } })
  if (verdict.status === 'review' && p.status !== 'review') {
    const flagged = await db.invoicePayment.update({ where: { id: p.id }, data: { status: 'review', reviewReason: verdict.reason.slice(0, 300) } })
    await db.auditLog.create({ data: { action: 'receivables.online_payment_review', entity: p.invoiceId ? 'CustomerInvoice' : 'CustomerAccount', entityId: p.invoiceId ?? p.userId, metadataJson: JSON.stringify({ ref, amount: p.amount, reason: verdict.reason, source }) } })
    return flagged
  }
  return p
}

async function recordPaid(paymentId: string, source: SettleSource) {
  const result = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invpay:${paymentId}`}))`
    const p = await tx.invoicePayment.findUnique({ where: { id: paymentId } })
    if (!p || p.status === 'paid') return { payment: p, fresh: false, invoice: null, overpaid: 0 }
    await lockCustomer(tx, p.userId)
    // No invoice: the customer paid their whole balance from their account page (docs/balance-payment-2026-12.md); the
    // payment goes to their oldest charges first, like any payment on the account.
    const invoice = p.invoiceId ? await tx.customerInvoice.findUnique({ where: { id: p.invoiceId } }) : null
    if (p.invoiceId && !invoice) throw new Error('Invoice payment without its invoice')
    const owed = await accountBalance(tx, p.userId)
    const due = invoice ? await openOnInvoice(tx as unknown as Client, invoice) : owed
    // Paid for a voided invoice: the money is the customer's credit, not a payment on that invoice.
    const entry = await tx.customerAccountEntry.create({ data: {
      userId: p.userId, type: 'PAYMENT', amount: -p.amount, currency: p.currency, method: 'CARD', invoiceId: invoice && !invoice.voidedAt ? invoice.id : null,
      note: invoice ? `Paid online by card: invoice ${invoice.number} (${p.gatewayRef})` : `Paid online by card: account balance (${p.gatewayRef})`, clientRef: `invpay:${p.id}`,
    } })
    const payment = await tx.invoicePayment.update({ where: { id: p.id }, data: { status: 'paid', entryId: entry.id, paidAt: new Date(), reviewReason: null } })
    const overpaid = Math.max(0, p.amount - Math.max(0, owed))
    await tx.auditLog.create({ data: { action: 'receivables.paid_online', entity: invoice ? 'CustomerInvoice' : 'CustomerAccount', entityId: invoice?.id ?? p.userId, metadataJson: JSON.stringify({ number: invoice?.number ?? null, balance: !invoice, ref: p.gatewayRef, amount: p.amount, currency: p.currency, dueBefore: due, owedBefore: owed, overpaid, voided: !!invoice?.voidedAt, source }) } })
    return { payment, fresh: true, invoice, overpaid }
  })
  if (result.fresh && result.payment) {
    const customer = await db.user.findUnique({ where: { id: result.payment.userId }, select: { email: true, name: true } })
    const to = realEmail(customer?.email)
    if (to) {
      const amount = money(result.payment.amount, result.payment.currency)
      const what = result.invoice ? `invoice ${result.invoice.number}` : 'your account balance'
      const text = `Thank you${customer?.name ? `, ${customer.name.split(/\s+/)[0]}` : ''}. We received your card payment of ${amount} for ${what}.`
      const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
      await sendEmail(to, result.invoice ? `Payment received: invoice ${result.invoice.number}` : 'Payment received: your account', `<p>${esc(text)}</p><p>Reference: ${esc(result.payment.gatewayRef)}</p>`, `${text}\nReference: ${result.payment.gatewayRef}`).catch(e => console.error('[invoice-pay] receipt email failed', e))
    }
  }
  return result.payment
}

// Attempts still waiting on the gateway, checked every hour (app/api/internal/invoice-payments): a customer who paid
// and closed the page before coming back, when the gateway's notification didn't arrive either.
// It goes through every due attempt of the last 3 days, oldest first, 50 at a time. It used to look at the oldest 50
// only, so once 50 attempts the gateway still called pending had piled up, newer ones were never checked. A run stops
// after 500 attempts or about 20 seconds; the next hour carries on.
export const SETTLE_BATCH = 50
export const SETTLE_MAX = 500
export async function settlePendingInvoicePayments(now = new Date(), budgetMs = 20_000) {
  const due = { status: 'pending', sessionId: { not: null }, createdAt: { lte: new Date(now.getTime() - 10 * 60_000), gte: new Date(now.getTime() - 3 * 86_400_000) } } as const
  const stopAt = Date.now() + budgetMs
  let paid = 0, failed = 0, errors = 0, checked = 0
  let after: { createdAt: Date; id: string } | null = null
  while (checked < SETTLE_MAX && Date.now() < stopAt) {
    // Keyset paging (oldest first): rows settled in an earlier batch leave the set without shifting the next page.
    const page: Array<{ id: string; gatewayRef: string; createdAt: Date }> = await db.invoicePayment.findMany({
      where: after ? { AND: [due, { OR: [{ createdAt: { gt: after.createdAt } }, { createdAt: after.createdAt, id: { gt: after.id } }] }] } : due,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: Math.min(SETTLE_BATCH, SETTLE_MAX - checked),
      select: { id: true, gatewayRef: true, createdAt: true },
    })
    for (const p of page) {
      try { const r = await settleInvoicePayment(p.gatewayRef, 'hourly'); if (r?.status === 'paid') paid += 1; else if (r?.status === 'failed') failed += 1 } catch { errors += 1 }
    }
    checked += page.length
    if (page.length < SETTLE_BATCH) break
    const last = page[page.length - 1]
    after = { createdAt: last.createdAt, id: last.id }
  }
  return { checked, paid, failed, errors }
}

// ---------------------------------------------------------------- staff: the link

type Actor = { id: string }
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

// Turn the customer's link off or on, and set (or clear) its last day.
export async function setInvoiceLink(actor: Actor, id: unknown, input: { on?: unknown; expiresOn?: unknown }) {
  const invoice = await db.customerInvoice.findUnique({ where: { id: String(id ?? '').slice(0, 40) } })
  if (!invoice) throw userError('Invoice not found.', 404)
  const on = input.on !== false
  let expiresOn: Date | null = null
  if (input.expiresOn !== undefined && input.expiresOn !== null && input.expiresOn !== '') {
    const raw = String(input.expiresOn)
    if (!DAY_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) throw userError('Enter the last day as a date.', 400)
    expiresOn = new Date(`${raw}T00:00:00Z`)
    if (expiresOn.getTime() < Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())) throw userError('The last day cannot be in the past.', 400)
  }
  const saved = await db.customerInvoice.update({ where: { id: invoice.id }, data: { linkOffAt: on ? null : invoice.linkOffAt ?? new Date(), linkExpiresOn: expiresOn } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.invoice_link_set', entity: 'CustomerInvoice', entityId: invoice.id, metadataJson: JSON.stringify({ number: invoice.number, on, expiresOn: expiresOn?.toISOString().slice(0, 10) ?? null }) } })
  return saved
}

// A new link: the old one stops working at once (someone it reached by mistake). The new one is on, with no last day.
export async function renewInvoiceLink(actor: Actor, id: unknown) {
  const invoice = await db.customerInvoice.findUnique({ where: { id: String(id ?? '').slice(0, 40) } })
  if (!invoice) throw userError('Invoice not found.', 404)
  const saved = await db.customerInvoice.update({ where: { id: invoice.id }, data: { linkVersion: { increment: 1 }, linkOffAt: null, linkExpiresOn: null } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.invoice_link_renewed', entity: 'CustomerInvoice', entityId: invoice.id, metadataJson: JSON.stringify({ number: invoice.number, version: saved.linkVersion }) } })
  return saved
}

// The invoice's card payments, newest first, for the staff screen.
export async function invoicePaymentsFor(invoiceId: string) {
  const rows = await db.invoicePayment.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' }, take: 50 })
  return rows.map(p => ({ id: p.id, ref: p.gatewayRef, amount: p.amount, currency: p.currency, status: p.status, reviewReason: p.reviewReason, at: p.createdAt.toISOString(), paidAt: p.paidAt?.toISOString() ?? null }))
}

// "Check with the bank" on one attempt (a customer says they paid).
export async function checkInvoicePayment(actor: Actor, invoiceId: unknown, paymentId: unknown) {
  const p = await db.invoicePayment.findUnique({ where: { id: String(paymentId ?? '').slice(0, 40) } })
  if (!p || p.invoiceId !== String(invoiceId ?? '')) throw userError('Payment not found.', 404)
  const r = await settleInvoicePayment(p.gatewayRef, 'staff')
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.online_payment_checked', entity: 'CustomerInvoice', entityId: p.invoiceId, metadataJson: JSON.stringify({ ref: p.gatewayRef, status: r?.status ?? null }) } })
  return r
}
