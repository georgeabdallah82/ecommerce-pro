import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockCustomer } from '@/lib/pos-balances'
import { accountBalance } from '@/lib/pos-accounts'
import { getPublicPaymentMethods } from '@/lib/payment-methods-public'
import { getPaymentProvider } from '@/lib/payments'
import { invoiceForLink, openOnInvoice } from '@/lib/invoice-online'
import { sendEmail } from '@/lib/email'
import { sendInvoiceProofPush } from '@/lib/push'
import { runInBackground } from '@/lib/background'
import { MAX_INVOICE_TOTAL } from '@/lib/receivables'
import { getStoreCurrency } from '@/lib/store-currency'

// "I paid by transfer" from an invoice's link (docs/invoice-transfer-proof-2026-12.md): bank, Whish or OMT, the
// owner's "Bank transfer" method (Settings > Payments). The customer sends a screenshot and, if they like, the amount;
// staff look at it on the invoice and approve (with the amount that really arrived) or reject it.
// - At most 3 waiting at once per invoice; the picture is checked by what it really is and kept privately.
// - Approved: one PAYMENT entry (method BANK_TRANSFER) for that invoice, once, under a lock on the receipt. The books
//   post it to Bank (lib/accounting.ts). More than is owed is the customer's credit; on a voided invoice, all of it.
// - Nothing about a checked receipt changes afterwards (database rule).

export const MAX_WAITING_PROOFS = 3
type Actor = { id: string }
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const realEmail = (e: string | null | undefined) => (e && e.includes('@') && !/@phone\.invalid$/i.test(e) ? e : null)

// How the customer can pay this invoice from its link: by card when the gateway is set up, by transfer when the owner
// takes transfers. Nothing when it is voided or nothing is owed.
export async function payOptions(invoice: { voidedAt: Date | null }, due: number) {
  if (invoice.voidedAt || due <= 0) return { card: false, bank: null }
  const methods = await getPublicPaymentMethods().catch(() => null)
  const provider = await getPaymentProvider().catch(() => null)
  return { card: provider?.name === 'areeba_mpgs', bank: methods?.bank ?? null }
}

export async function waitingProofs(invoiceId: string) {
  return db.invoicePaymentProof.count({ where: { invoiceId, status: 'waiting' } })
}

// A receipt from the customer. stored: the picture, already saved privately (the route saves it, and removes it again
// when this refuses).
export async function addInvoiceProof(id: string, token: string, stored: { key: string; contentType: string; sizeBytes: number }, input: { statedAmount?: unknown; note?: unknown }) {
  const found = await invoiceForLink(id, token)
  if (!found) throw userError('This invoice link is not valid.', 404)
  if (found.state !== 'on') throw userError('This invoice link is no longer active. Please contact us.', 410)
  const { invoice } = found
  const due = await openOnInvoice(db, invoice)
  const options = await payOptions(invoice, due)
  if (!options.bank) throw userError(invoice.voidedAt ? 'This invoice was cancelled; there is nothing to pay.' : due <= 0 ? 'This invoice is already paid. Thank you!' : 'Payment by transfer is not available for this invoice. Please contact us.', 409)
  const raw = String(input.statedAmount ?? '').trim()
  const statedAmount = raw ? Math.round(Number(raw) * 100) : null
  if (statedAmount !== null && (!Number.isSafeInteger(statedAmount) || statedAmount < 1 || statedAmount > MAX_INVOICE_TOTAL)) throw userError('Enter the amount you sent, like 65.00, or leave it empty.', 400)
  const note = String(input.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null
  const proof = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invproof-invoice:${invoice.id}`}))`
    const waiting = await tx.invoicePaymentProof.count({ where: { invoiceId: invoice.id, status: 'waiting' } })
    if (waiting >= MAX_WAITING_PROOFS) throw userError('We already have receipts for this invoice waiting to be checked. We will confirm them soon.', 429, 'PROOF_LIMIT')
    const created = await tx.invoicePaymentProof.create({ data: { invoiceId: invoice.id, userId: invoice.userId, key: stored.key, contentType: stored.contentType, sizeBytes: stored.sizeBytes, statedAmount, note } })
    await tx.auditLog.create({ data: { action: 'receivables.transfer_proof_sent', entity: 'CustomerInvoice', entityId: invoice.id, metadataJson: JSON.stringify({ number: invoice.number, statedAmount, bytes: stored.sizeBytes }) } })
    return created
  })
  runInBackground(sendInvoiceProofPush({ id: invoice.id, number: invoice.number, amount: statedAmount ?? due, currency: invoice.currency }).catch(e => console.error('[invoice-proof] push failed', e)))
  return proof
}

// Staff confirm what arrived. amount: cents actually received (default: what the customer stated).
export const approveInvoiceProof = (actor: Actor, invoiceId: unknown, proofId: unknown, amount: unknown) => approveProof(actor, { invoiceId: String(invoiceId ?? '') }, proofId, amount)
// A receipt for a customer's whole balance (no invoice, docs/balance-payment-2026-12.md), checked on their statement.
export const approveBalanceProof = (actor: Actor, userId: unknown, proofId: unknown, amount: unknown) => approveProof(actor, { invoiceId: null, userId: String(userId ?? '') }, proofId, amount)

type Expect = { invoiceId: string } | { invoiceId: null; userId: string }
const matches = (proof: { invoiceId: string | null; userId: string }, expect: Expect) => expect.invoiceId === null ? proof.invoiceId === null && proof.userId === expect.userId : proof.invoiceId === expect.invoiceId

async function approveProof(actor: Actor, expect: Expect, proofId: unknown, amount: unknown) {
  const id = String(proofId ?? '').slice(0, 40)
  const result = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invproof:${id}`}))`
    const proof = await tx.invoicePaymentProof.findUnique({ where: { id } })
    if (!proof || !matches(proof, expect)) throw userError('Receipt not found.', 404)
    if (proof.status !== 'waiting') throw userError('This receipt was already checked.', 409, 'PROOF_CHECKED')
    const cents = amount === undefined || amount === null || amount === '' ? proof.statedAmount : Number(amount)
    if (!Number.isSafeInteger(cents) || !cents || cents < 1 || cents > MAX_INVOICE_TOTAL) throw userError('Enter the amount that arrived.', 400)
    await lockCustomer(tx, proof.userId)
    const invoice = proof.invoiceId ? await tx.customerInvoice.findUnique({ where: { id: proof.invoiceId } }) : null
    if (proof.invoiceId && !invoice) throw userError('Invoice not found.', 404)
    const currency = invoice?.currency ?? (await getStoreCurrency())
    const owedBefore = await accountBalance(tx, proof.userId)
    const dueBefore = invoice ? await openOnInvoice(tx as unknown as typeof db, invoice) : Math.max(0, owedBefore)
    const entry = await tx.customerAccountEntry.create({ data: {
      userId: proof.userId, type: 'PAYMENT', amount: -cents, currency, method: 'BANK_TRANSFER', invoiceId: invoice && !invoice.voidedAt ? invoice.id : null,
      actorId: actor.id, note: invoice ? `Transfer for invoice ${invoice.number} (receipt checked)` : 'Transfer for the account balance (receipt checked)', clientRef: `invproof:${proof.id}`,
    } })
    const saved = await tx.invoicePaymentProof.update({ where: { id: proof.id }, data: { status: 'approved', amount: cents, entryId: entry.id, reviewedById: actor.id, reviewedAt: new Date() } })
    const overpaid = Math.max(0, cents - Math.max(0, owedBefore))
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.transfer_proof_approved', entity: invoice ? 'CustomerInvoice' : 'CustomerAccount', entityId: invoice?.id ?? proof.userId, metadataJson: JSON.stringify({ number: invoice?.number ?? null, balance: !invoice, proof: proof.id, amount: cents, stated: proof.statedAmount, dueBefore, owedBefore, overpaid, voided: !!invoice?.voidedAt }) } })
    return { proof: saved, invoice, currency, overpaid, dueAfter: Math.max(0, dueBefore - cents) }
  })
  const customer = await db.user.findUnique({ where: { id: result.proof.userId }, select: { email: true, name: true } })
  const to = realEmail(customer?.email)
  if (to) {
    const amt = money(result.proof.amount!, result.currency)
    const what = result.invoice ? `invoice ${result.invoice.number}` : 'your account balance'
    const text = `Thank you${customer?.name ? `, ${customer.name.split(/\s+/)[0]}` : ''}. We received your transfer of ${amt} for ${what}.${result.dueAfter > 0 ? ` ${money(result.dueAfter, result.currency)} is still due.` : ''}`
    const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
    await sendEmail(to, result.invoice ? `Payment received: invoice ${result.invoice.number}` : 'Payment received: your account', `<p>${esc(text)}</p>`, text).catch(e => console.error('[invoice-proof] receipt email failed', e))
  }
  return result
}

export const rejectInvoiceProof = (actor: Actor, invoiceId: unknown, proofId: unknown, reason: unknown) => rejectProof(actor, { invoiceId: String(invoiceId ?? '') }, proofId, reason)
export const rejectBalanceProof = (actor: Actor, userId: unknown, proofId: unknown, reason: unknown) => rejectProof(actor, { invoiceId: null, userId: String(userId ?? '') }, proofId, reason)

async function rejectProof(actor: Actor, expect: Expect, proofId: unknown, reason: unknown) {
  const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (why.length < 3) throw userError('Say why the receipt is not accepted.', 400)
  const id = String(proofId ?? '').slice(0, 40)
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invproof:${id}`}))`
    const proof = await tx.invoicePaymentProof.findUnique({ where: { id } })
    if (!proof || !matches(proof, expect)) throw userError('Receipt not found.', 404)
    if (proof.status !== 'waiting') throw userError('This receipt was already checked.', 409, 'PROOF_CHECKED')
    const saved = await tx.invoicePaymentProof.update({ where: { id }, data: { status: 'rejected', rejectReason: why, reviewedById: actor.id, reviewedAt: new Date() } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.transfer_proof_rejected', entity: proof.invoiceId ? 'CustomerInvoice' : 'CustomerAccount', entityId: proof.invoiceId ?? proof.userId, metadataJson: JSON.stringify({ proof: id, reason: why, balance: !proof.invoiceId }) } })
    return saved
  })
}

export async function proofsFor(invoiceId: string) {
  const rows = await db.invoicePaymentProof.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' }, take: 50 })
  return rows.map(p => ({ id: p.id, at: p.createdAt.toISOString(), statedAmount: p.statedAmount, note: p.note, status: p.status, amount: p.amount, rejectReason: p.rejectReason, reviewedAt: p.reviewedAt?.toISOString() ?? null }))
}

// Receipts waiting to be checked, for Customer accounts: newest first, with their invoice.
export async function waitingProofList() {
  const rows = await db.invoicePaymentProof.findMany({ where: { status: 'waiting' }, orderBy: { createdAt: 'desc' }, take: 50, include: { invoice: { select: { id: true, number: true, currency: true } } } })
  // A receipt for the whole balance has no invoice: it is checked on the customer's statement.
  const balanceUsers = [...new Set(rows.filter(p => !p.invoice).map(p => p.userId))]
  const [names, currency] = await Promise.all([
    balanceUsers.length ? db.user.findMany({ where: { id: { in: balanceUsers } }, select: { id: true, name: true, email: true } }) : [],
    getStoreCurrency(),
  ])
  return rows.map(p => {
    const u = names.find(n => n.id === p.userId)
    return { id: p.id, at: p.createdAt.toISOString(), statedAmount: p.statedAmount, invoiceId: p.invoice?.id ?? null, number: p.invoice?.number ?? null, userId: p.userId, customer: p.invoice ? null : (u?.name?.trim() || u?.email || 'Customer'), currency: p.invoice?.currency ?? currency }
  })
}
