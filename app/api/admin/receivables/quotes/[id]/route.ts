import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { sendEmail } from '@/lib/email'
import { quoteDocument, quoteHtml, quoteWhatsappText } from '@/lib/quote-doc'
import { quoteLink, storeBaseFor } from '@/lib/invoice-access'
import { whatsappLink } from '@/lib/receivables'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One quote (docs/customer-quotes-2026-12.md). GET: the document, its HTML, the customer's link and a WhatsApp message
// (receivables.view). POST { action: 'email' }: email it with the link (receivables.manage), at most once every 10
// minutes per quote, logged.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('receivables.view')
    const doc = await quoteDocument((await params).id)
    const link = quoteLink(doc.id, storeBaseFor(req.url), doc.linkVersion)
    const open = doc.state === 'open'
    return json({ doc, html: quoteHtml(doc), link, whatsapp: open ? whatsappLink(doc.customer.phone, quoteWhatsappText(doc, link), doc.shop.country) : null, canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the quote', 400, NO_STORE) }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (body?.action !== 'email') throw userError('Unknown action.', 400)
    const doc = await quoteDocument((await params).id)
    if (doc.state !== 'open') throw userError('Only an open quote can be sent.', 409)
    if (!doc.customer.email) throw userError('This customer has no email address. Send it on WhatsApp instead.', 409, 'NO_EMAIL')
    const claimed = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quote-email:${doc.id}`}))`
      const recent = await tx.auditLog.findFirst({ where: { action: 'receivables.quote_emailed', entityId: doc.id, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true } })
      if (recent) return false
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.quote_emailed', entity: 'CustomerQuote', entityId: doc.id, metadataJson: JSON.stringify({ number: doc.number, to: doc.customer.email }) } })
      return true
    })
    if (!claimed) throw userError('This quote was emailed in the last few minutes.', 429, 'SENT_RECENTLY')
    const link = quoteLink(doc.id, storeBaseFor(req.url), doc.linkVersion)
    const r = await sendEmail(doc.customer.email, `Quote ${doc.number} from ${doc.shop.name}`, quoteHtml(doc, undefined, link), quoteWhatsappText(doc, link))
    return json({ sent: r.sent, skipped: r.skipped, to: doc.customer.email }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to send the quote', 400, NO_STORE) }
}
