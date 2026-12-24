import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { acceptQuote, cancelQuote, createQuote, listQuotes } from '@/lib/quotes-server'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Customer accounts > Quotes (docs/customer-quotes-2026-12.md). GET: every quote (receivables.view). POST
// (receivables.manage): { action: 'quote' } makes one; 'invoice' turns one into an invoice; 'cancel' takes one back.
export async function GET() {
  try {
    const user = await requirePermission('receivables.view')
    return json({ quotes: await listQuotes(), currency: await getStoreCurrency(), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load quotes', 500, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'quote': return json({ quote: await createQuote(actor, body) }, { status: 201, headers: NO_STORE })
      case 'invoice': { const r = await acceptQuote(body.id, actor); return json({ invoice: { id: r.invoice.id, number: r.invoice.number }, replay: r.replay }, { headers: NO_STORE }) }
      case 'cancel': return json({ quote: await cancelQuote(actor, body.id, body.reason) }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) { return routeError(e, 'Unable to save', 400, NO_STORE) }
}
