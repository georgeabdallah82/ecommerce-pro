import { randomBytes } from 'node:crypto'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { lockCustomer } from '@/lib/pos-balances'
import { accountBalance } from '@/lib/pos-accounts'
import { getPaymentProvider, paymentReturnToken } from '@/lib/payments'
import { getPublicPaymentMethods } from '@/lib/payment-methods-public'
import { getStoreCurrency } from '@/lib/store-currency'
import { INVOICE_PAYMENT_PREFIX, settleInvoicePayment } from '@/lib/invoice-online'
import { MAX_WAITING_PROOFS } from '@/lib/invoice-proof'
import { MAX_INVOICE_TOTAL } from '@/lib/receivables'
import { armHourlyJobs } from '@/lib/hourly-jobs-storage'
import { runInBackground } from '@/lib/background'
import { sendInvoiceProofPush } from '@/lib/push'

// A customer pays their whole balance from their account page (docs/balance-payment-2026-12.md), by card or with a
// transfer receipt, instead of one invoice at a time. Signed-in only: the customer's own session is the key, so no
// new link exists that could reach someone else.
// - Card: the same attempt record and gateway checks as an invoice's card payment (lib/invoice-online.ts), with no
//   invoice. The amount is what they owe when they start; paid, one PAYMENT entry (CARD) that pays the oldest
//   charges first. The return link, the gateway's notification and the hourly check settle it the same way.
// - Transfer: the same receipt record as an invoice's (lib/invoice-proof.ts), with no invoice; staff check it on the
//   customer's statement in Customer accounts.

const newRef = () => `${INVOICE_PAYMENT_PREFIX}${randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, '').toUpperCase().padEnd(12, '0').slice(0, 12)}`
const realEmail = (e: string | null | undefined) => (e && e.includes('@') && !/@phone\.invalid$/i.test(e) ? e : null)

// What the account page offers: what they owe now, and how they can pay it.
export async function balancePayState(userId: string) {
  const [owed, currency, methods, provider, waiting, pending] = await Promise.all([
    accountBalance(db, userId), getStoreCurrency(), getPublicPaymentMethods().catch(() => null), getPaymentProvider().catch(() => null),
    db.invoicePaymentProof.count({ where: { userId, invoiceId: null, status: 'waiting' } }),
    db.invoicePayment.count({ where: { userId, invoiceId: null, status: { in: ['pending', 'review'] }, sessionId: { not: null }, createdAt: { gte: new Date(Date.now() - 3 * 86_400_000) } } }),
  ])
  const due = Math.max(0, owed)
  return { owed: due, currency, card: due > 0 && provider?.name === 'areeba_mpgs', bank: due > 0 ? methods?.bank ?? null : null, waitingProofs: waiting, pendingCard: pending }
}

// "Pay my balance by card": an attempt for what they owe now, and the gateway's session for its secure page.
export async function startBalanceCardPayment(userId: string, siteUrl: string) {
  const provider = await getPaymentProvider()
  if (provider.name !== 'areeba_mpgs' || !siteUrl) throw userError('Online payment is not available right now. Please contact us to pay your balance.', 400)
  // An earlier attempt may have gone through without the customer coming back: check it first, so the same money
  // isn't taken twice.
  const earlier = await db.invoicePayment.findMany({ where: { userId, invoiceId: null, status: 'pending', createdAt: { gte: new Date(Date.now() - 3 * 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 3, select: { gatewayRef: true } })
  for (const p of earlier) await settleInvoicePayment(p.gatewayRef, 'start').catch(e => console.error('[balance-pay] could not check an earlier attempt', e))
  const currency = await getStoreCurrency()
  const attempt = await db.$transaction(async tx => {
    await lockCustomer(tx, userId)
    const owed = await accountBalance(tx, userId)
    if (owed <= 0) throw userError('You have nothing to pay. Thank you!', 409, 'ALREADY_PAID')
    if (owed > MAX_INVOICE_TOTAL) throw userError('Your balance is too large to pay online in one go. Please contact us.', 400)
    return tx.invoicePayment.create({ data: { invoiceId: null, userId, gatewayRef: newRef(), provider: provider.name, amount: owed, currency } })
  })
  const customer = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  const returnUrl = `${siteUrl}/api/payments/areeba/invoice-return?ref=${encodeURIComponent(attempt.gatewayRef)}&token=${encodeURIComponent(paymentReturnToken(attempt.gatewayRef))}`
  try {
    const session = await provider.createPayment({ orderId: attempt.gatewayRef, amount: attempt.amount, currency: attempt.currency, email: realEmail(customer?.email) ?? undefined, returnUrl })
    await db.invoicePayment.update({ where: { id: attempt.id }, data: { sessionId: session.externalId || null, successIndicator: session.clientCheckout?.successIndicator || null } })
    if (!session.clientCheckout) throw new Error('The gateway gave no secure payment page')
    runInBackground(armHourlyJobs())
    await db.auditLog.create({ data: { actorId: userId, action: 'receivables.balance_payment_started', entity: 'CustomerAccount', entityId: userId, metadataJson: JSON.stringify({ ref: attempt.gatewayRef, amount: attempt.amount, currency }) } })
    return { amount: attempt.amount, currency: attempt.currency, checkout: { type: 'mpgs' as const, merchantId: session.clientCheckout.merchantId, sessionId: session.clientCheckout.sessionId, scriptUrl: session.clientCheckout.scriptUrl } }
  } catch (e) {
    const withSession = await db.invoicePayment.findUnique({ where: { id: attempt.id }, select: { sessionId: true } })
    if (!withSession?.sessionId) await db.invoicePayment.update({ where: { id: attempt.id }, data: { status: 'failed' } }).catch(() => undefined)
    console.error('[balance-pay] could not start a card payment', e)
    throw userError('Unable to start the payment right now. Please try again.', 502)
  }
}

// "I paid by transfer" for the whole balance. stored: the picture, already saved privately by the route.
export async function addBalanceProof(userId: string, stored: { key: string; contentType: string; sizeBytes: number }, input: { statedAmount?: unknown; note?: unknown }) {
  const state = await balancePayState(userId)
  if (!state.bank) throw userError(state.owed <= 0 ? 'You have nothing to pay. Thank you!' : 'Payment by transfer is not available right now. Please contact us.', 409)
  const raw = String(input.statedAmount ?? '').trim()
  const statedAmount = raw ? Math.round(Number(raw) * 100) : null
  if (statedAmount !== null && (!Number.isSafeInteger(statedAmount) || statedAmount < 1 || statedAmount > MAX_INVOICE_TOTAL)) throw userError('Enter the amount you sent, like 65.00, or leave it empty.', 400)
  const note = String(input.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null
  const proof = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invproof-balance:${userId}`}))`
    const waiting = await tx.invoicePaymentProof.count({ where: { userId, invoiceId: null, status: 'waiting' } })
    if (waiting >= MAX_WAITING_PROOFS) throw userError('We already have receipts from you waiting to be checked. We will confirm them soon.', 429, 'PROOF_LIMIT')
    const created = await tx.invoicePaymentProof.create({ data: { invoiceId: null, userId, key: stored.key, contentType: stored.contentType, sizeBytes: stored.sizeBytes, statedAmount, note } })
    await tx.auditLog.create({ data: { actorId: userId, action: 'receivables.transfer_proof_sent', entity: 'CustomerAccount', entityId: userId, metadataJson: JSON.stringify({ balance: true, statedAmount, owed: state.owed, bytes: stored.sizeBytes }) } })
    return created
  })
  runInBackground(sendInvoiceProofPush({ id: null, userId, number: null, amount: statedAmount ?? state.owed, currency: state.currency }).catch(e => console.error('[balance-proof] push failed', e)))
  return proof
}

// For the customer's statement in Customer accounts: their balance receipts and card payments, newest first.
export async function balanceProofsFor(userId: string) {
  const rows = await db.invoicePaymentProof.findMany({ where: { userId, invoiceId: null }, orderBy: { createdAt: 'desc' }, take: 50 })
  return rows.map(p => ({ id: p.id, at: p.createdAt.toISOString(), statedAmount: p.statedAmount, note: p.note, status: p.status, amount: p.amount, rejectReason: p.rejectReason, reviewedAt: p.reviewedAt?.toISOString() ?? null }))
}

export async function balancePaymentsFor(userId: string) {
  const rows = await db.invoicePayment.findMany({ where: { userId, invoiceId: null }, orderBy: { createdAt: 'desc' }, take: 50 })
  return rows.map(p => ({ id: p.id, ref: p.gatewayRef, amount: p.amount, currency: p.currency, status: p.status, reviewReason: p.reviewReason, at: p.createdAt.toISOString(), paidAt: p.paidAt?.toISOString() ?? null }))
}

// "Check with the bank" on one balance attempt (the customer says they paid).
export async function checkBalancePayment(actor: { id: string }, userId: unknown, paymentId: unknown) {
  const p = await db.invoicePayment.findUnique({ where: { id: String(paymentId ?? '').slice(0, 40) } })
  if (!p || p.invoiceId !== null || p.userId !== String(userId ?? '')) throw userError('Payment not found.', 404)
  const r = await settleInvoicePayment(p.gatewayRef, 'staff')
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.online_payment_checked', entity: 'CustomerAccount', entityId: p.userId, metadataJson: JSON.stringify({ ref: p.gatewayRef, status: r?.status ?? null }) } })
  return r
}
