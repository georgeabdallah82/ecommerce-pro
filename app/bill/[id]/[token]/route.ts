import { invoiceDocument, invoiceHtml, type CustomerBar } from '@/lib/invoice-doc'
import { INVOICE_PAGE_HEADERS } from '@/lib/invoice-page-headers'
import { canPayOnline, invoiceForLink } from '@/lib/invoice-online'
import { getStoreIdentity } from '@/lib/store-identity'

const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

// How a card payment just made went (the return link sends the customer back here with ?payment=).
const NOTICES: Record<string, NonNullable<CustomerBar['notice']>> = {
  paid: { kind: 'ok', text: 'Thank you! Your payment was received.' },
  pending: { kind: 'warn', text: 'Your payment is being confirmed. This page will show it as paid once the bank confirms.' },
  failed: { kind: 'warn', text: 'The payment did not go through. No money was taken. You can try again.' },
}

// The customer's copy of one invoice, read only (docs/customer-invoices-print-2026-12.md), with "Pay by card" when it
// can be paid online (docs/invoice-online-payment-2026-12.md). A wrong or missing code and an invoice that doesn't
// exist look the same: "not found", so the link gives nothing away about other invoices. A link staff turned off, or
// past its last day, says so.
export async function GET(req: Request, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  try {
    const found = await invoiceForLink(id, token)
    if (!found) return notFound()
    if (found.state !== 'on') {
      const shop = await getStoreIdentity()
      return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link no longer active</title><style>body{font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#121212;margin:0;padding:32px 20px;line-height:1.5}main{max-width:520px;margin:0 auto}</style></head><body><main><h1>This link is no longer active</h1><p>Please contact ${esc(shop.name)} for a copy of this invoice.</p></main></body></html>`, { status: 410, headers: INVOICE_PAGE_HEADERS })
    }
    const doc = await invoiceDocument(found.invoice.id)
    const payUrl = await canPayOnline(found.invoice, doc.due) ? `/bill/${encodeURIComponent(doc.id)}/${encodeURIComponent(token)}/pay` : null
    const status = new URL(req.url).searchParams.get('payment') || ''
    const notice = status === 'paid' && doc.due > 0 ? NOTICES.pending : NOTICES[status] ?? null
    return new Response(invoiceHtml(doc, undefined, { payUrl, notice }), { status: 200, headers: INVOICE_PAGE_HEADERS })
  } catch { return notFound() }
}
