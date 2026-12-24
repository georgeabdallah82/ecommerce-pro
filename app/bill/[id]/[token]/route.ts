import { invoiceDocument, invoiceHtml } from '@/lib/invoice-doc'
import { isValidInvoiceViewToken } from '@/lib/invoice-access'
import { INVOICE_PAGE_HEADERS } from '@/lib/invoice-page-headers'

const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })

// The customer's copy of one invoice, read only (docs/customer-invoices-print-2026-12.md). A wrong or missing code and an
// invoice that doesn't exist look the same: "not found", so the link gives nothing away about other invoices.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params
  if (!isValidInvoiceViewToken(id, token)) return notFound()
  try {
    const doc = await invoiceDocument(id)
    return new Response(invoiceHtml(doc), { status: 200, headers: INVOICE_PAGE_HEADERS })
  } catch { return notFound() }
}
