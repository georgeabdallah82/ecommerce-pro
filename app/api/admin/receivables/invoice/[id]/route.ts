import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { emailInvoice } from '@/lib/invoice-email'
import { invoiceDocument, invoiceHtml, invoiceWhatsapp } from '@/lib/invoice-doc'
import { invoiceLink, linkState, storeBaseFor } from '@/lib/invoice-access'
import { checkInvoicePayment, invoicePaymentsFor, renewInvoiceLink, setInvoiceLink } from '@/lib/invoice-online'
import { approveInvoiceProof, proofsFor, rejectInvoiceProof } from '@/lib/invoice-proof'
import { createCreditNote, creditableOn, creditNotesFor } from '@/lib/credit-notes'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One customer invoice as a printable A4 document (docs/customer-invoices-print-2026-12.md). GET: the document, its HTML
// a WhatsApp message, the customer's private link and its card payments (receivables.view;
// docs/customer-invoices-print-2026-12.md, docs/invoice-online-payment-2026-12.md). POST { action: 'email' }: email it to the customer (receivables.manage), at
// most once every 10 minutes per invoice, logged.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('receivables.view')
    const doc = await invoiceDocument((await params).id)
    const link = invoiceLink(doc.id, storeBaseFor(req.url), doc.link.version)
    const state = linkState({ linkOffAt: doc.link.offAt, linkExpiresOn: doc.link.expiresOn })
    const [payments, proofs, creditNotes, creditable] = await Promise.all([invoicePaymentsFor(doc.id), proofsFor(doc.id), creditNotesFor(doc.id), creditableOn(doc.id)])
    return json({ doc, html: invoiceHtml(doc), link, linkState: state, payments, proofs, creditNotes, creditable, whatsapp: doc.voided ? null : invoiceWhatsapp(doc, state === 'on' ? link : undefined), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the invoice', 400, NO_STORE) }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const id = (await params).id
    // The customer's link: on or off, a last day, or a new link (the old one stops working). A card payment: ask the bank.
    if (body?.action === 'link') { await setInvoiceLink(actor, id, { on: body.on, expiresOn: body.expiresOn }); return json({ ok: true }, { headers: NO_STORE }) }
    if (body?.action === 'new-link') { await renewInvoiceLink(actor, id); return json({ ok: true }, { headers: NO_STORE }) }
    // A credit note (docs/credit-notes-2026-12.md): like a write-off, it needs a recent sign-in.
    if (body?.action === 'credit-note') { await assertRecentSignIn(actor); const r = await createCreditNote(actor, id, body); return json({ creditNote: { id: r.creditNote.id, number: r.creditNote.number, total: r.creditNote.total, payoutAmount: r.creditNote.payoutAmount } }, { status: 201, headers: NO_STORE }) }
    // A transfer receipt the customer sent (docs/invoice-transfer-proof-2026-12.md): approve with the amount that arrived, or reject.
    if (body?.action === 'approve-proof') { const r = await approveInvoiceProof(actor, id, body.proofId, body.amount); return json({ amount: r.proof.amount, overpaid: r.overpaid }, { headers: NO_STORE }) }
    if (body?.action === 'reject-proof') { await rejectInvoiceProof(actor, id, body.proofId, body.reason); return json({ ok: true }, { headers: NO_STORE }) }
    if (body?.action === 'check-payment') { const r = await checkInvoicePayment(actor, id, body.paymentId); return json({ status: r?.status ?? null }, { headers: NO_STORE }) }
    if (body?.action !== 'email') throw userError('Unknown action.', 400)
    const doc = await invoiceDocument(id)
    if (doc.voided) throw userError('This invoice was voided; there is nothing to send.', 409)
    if (!doc.customer.email) throw userError('This customer has no email address. Send it on WhatsApp instead.', 409, 'NO_EMAIL')
    const claimed = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-email:${doc.id}`}))`
      const recent = await tx.auditLog.findFirst({ where: { action: 'receivables.invoice_emailed', entityId: doc.id, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true } })
      if (recent) return false
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.invoice_emailed', entity: 'CustomerInvoice', entityId: doc.id, metadataJson: JSON.stringify({ number: doc.number, to: doc.customer.email, due: doc.due }) } })
      return true
    })
    if (!claimed) throw userError('This invoice was emailed in the last few minutes.', 429, 'SENT_RECENTLY')
    const r = await emailInvoice(doc, storeBaseFor(req.url))
    return json({ sent: r.sent, skipped: r.skipped, to: doc.customer.email }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to send the invoice', 400, NO_STORE) }
}
