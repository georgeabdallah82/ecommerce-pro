import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { sendEmail } from '@/lib/email'
import { invoiceDocument, invoiceHtml, invoiceWhatsapp } from '@/lib/invoice-doc'
import { invoiceLink, storeBaseFor } from '@/lib/invoice-access'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One customer invoice as a printable A4 document (docs/customer-invoices-print-2026-12.md). GET: the document, its HTML
// a WhatsApp message and the customer's private link (receivables.view; docs/customer-invoices-print-2026-12.md). POST { action: 'email' }: email it to the customer (receivables.manage), at
// most once every 10 minutes per invoice, logged.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('receivables.view')
    const doc = await invoiceDocument((await params).id)
    const link = invoiceLink(doc.id, storeBaseFor(req.url))
    return json({ doc, html: invoiceHtml(doc), link, whatsapp: doc.voided ? null : invoiceWhatsapp(doc, link), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the invoice', 400, NO_STORE) }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (body?.action !== 'email') throw userError('Unknown action.', 400)
    const doc = await invoiceDocument((await params).id)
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
    const text = [`Invoice ${doc.number} from ${doc.shop.name}`, `Date: ${doc.issuedOn}  Due: ${doc.dueOn}`, '', ...doc.lines.map(l => `${l.quantity} x ${l.description}: ${(l.total / 100).toFixed(2)}`), '', `Total: ${doc.currency} ${(doc.total / 100).toFixed(2)}`, `Due: ${doc.currency} ${(doc.due / 100).toFixed(2)}`].join('\n')
    const link = invoiceLink(doc.id, storeBaseFor(req.url))
    const r = await sendEmail(doc.customer.email, `Invoice ${doc.number} from ${doc.shop.name}`, invoiceHtml(doc, link), `${text}\n\nView it online: ${link}`)
    return json({ sent: r.sent, skipped: r.skipped, to: doc.customer.email }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to send the invoice', 400, NO_STORE) }
}
