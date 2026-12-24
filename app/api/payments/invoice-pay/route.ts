import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { clientIp } from '@/lib/request-ip'
import { startInvoiceCardPayment } from '@/lib/invoice-online'
import { configuredSiteUrl } from '@/lib/site-url'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// "Pay by card" on a customer's invoice link (docs/invoice-online-payment-2026-12.md). The link's code is the only key:
// POST { id, token } starts an attempt for what is open on the invoice and returns the gateway's secure page session.
export async function POST(req: Request) {
  try {
    const limit = await consumeDurableRateLimit(`invoice-link-pay:${clientIp(req.headers)}`, 10, 10 * 60_000)
    if (!limit.allowed) return json({ error: 'Too many attempts. Please try again later.' }, { status: 429, headers: NO_STORE })
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const r = await startInvoiceCardPayment(String(body?.id ?? ''), String(body?.token ?? ''), configuredSiteUrl())
    return json(r, { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to start the payment right now. Please try again.', 400, NO_STORE) }
}
