import { quoteDocument, quoteHtml } from '@/lib/quote-doc'
import { acceptQuote, declineQuote, quoteForLink } from '@/lib/quotes-server'
import { QUOTE_PAGE_HEADERS } from '@/lib/invoice-page-headers'
import { invoiceViewToken } from '@/lib/invoice-access'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { clientIp } from '@/lib/request-ip'

// Relative: the customer stays on the address they are on (the URL the Worker sees can name another host, and the page's
// form-action 'self' refuses a redirect to it).
const seeOther = (path: string) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } })
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })

const NOTICES: Record<string, { kind: 'ok' | 'warn'; text: string }> = {
  declined: { kind: 'ok', text: 'Thank you for letting us know. This quote is now declined.' },
  expired: { kind: 'warn', text: 'This quote has expired. Please contact us for a new one.' },
  closed: { kind: 'warn', text: 'This quote can no longer be answered.' },
  busy: { kind: 'warn', text: 'Too many tries. Please wait a few minutes and try again.' },
}

// A customer's copy of one quote (docs/customer-quotes-2026-12.md), with Accept and Decline while it is open. The page
// runs no scripts: the buttons are plain forms that post back here. Accepted, the customer goes to the invoice it
// became, where they can pay it. A wrong code and a quote that doesn't exist both answer "not found".
export async function GET(req: Request, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  try {
    const quote = await quoteForLink(id, token)
    if (!quote) return notFound()
    const doc = await quoteDocument(quote.id)
    const status = new URL(req.url).searchParams.get('done') || ''
    const invoiceUrl = doc.invoice ? `/bill/${encodeURIComponent(doc.invoice.id)}/${invoiceViewToken(doc.invoice.id, doc.invoice.linkVersion)}` : null
    return new Response(quoteHtml(doc, { formUrl: `/quote/${encodeURIComponent(doc.id)}/${encodeURIComponent(token)}`, notice: NOTICES[status] ?? null, invoiceUrl }), { status: 200, headers: QUOTE_PAGE_HEADERS })
  } catch { return notFound() }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  const quote = await quoteForLink(id, token).catch(() => null)
  if (!quote) return notFound()
  const back = (done: string) => seeOther(`/quote/${encodeURIComponent(quote.id)}/${encodeURIComponent(token)}?done=${done}`)
  const limit = await consumeDurableRateLimit(`quote-answer:${clientIp(req.headers)}`, 10, 10 * 60_000)
  if (!limit.allowed) return back('busy')
  const form = await req.formData().catch(() => null)
  const action = String(form?.get('action') ?? '')
  try {
    if (action === 'accept') {
      const { invoice } = await acceptQuote(quote.id, null)
      return seeOther(`/bill/${encodeURIComponent(invoice.id)}/${invoiceViewToken(invoice.id, invoice.linkVersion)}`)
    }
    if (action === 'decline') { await declineQuote(quote.id, form?.get('reason')); return back('declined') }
    return back('closed')
  } catch (e: any) {
    return back(e?.code === 'QUOTE_EXPIRED' ? 'expired' : 'closed')
  }
}
