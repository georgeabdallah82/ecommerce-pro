import { requireUser } from '@/lib/auth'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { startBalanceCardPayment } from '@/lib/balance-payment'
import { configuredSiteUrl } from '@/lib/site-url'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// "Pay my balance by card" on the account page (docs/balance-payment-2026-12.md). Signed-in customers only: it starts
// an attempt for what they owe now and returns the gateway's secure page session.
export async function POST() {
  try {
    const user = await requireUser()
    const limit = await consumeDurableRateLimit(`balance-pay:${user.id}`, 10, 10 * 60_000)
    if (!limit.allowed) return json({ error: 'Too many attempts. Please try again later.' }, { status: 429, headers: NO_STORE })
    return json(await startBalanceCardPayment(user.id, configuredSiteUrl()), { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to start the payment right now. Please try again.', 400, NO_STORE) }
}
