import { isInternalJobRequest } from '@/lib/internal-job'
import { alertCheckoutRefusals, alertHungRequests } from '@/lib/order-alerts'
import { CHECKOUT_REFUSAL_THRESHOLD, HANG_THRESHOLD, checkoutRefusalSummary, hangSummary, parseWatchState } from '@/lib/production-watch'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// The Worker counted hung requests or refused checkouts past their limit (worker.ts, lib/production-watch.ts). Only
// the Worker's own key or the CRON_SECRET bearer is accepted. The owner is told like for server errors
// (lib/order-alerts.ts).
export async function POST(req: Request) {
  if (!isInternalJobRequest(req)) return json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  const body = (await req.json().catch(() => null)) as { kind?: unknown; state?: unknown } | null
  const state = parseWatchState(JSON.stringify(body?.state ?? null))
  if (body?.kind === 'hangs') {
    if (!state || state.count < HANG_THRESHOLD) return json({ error: 'Nothing to report' }, { status: 400, headers: NO_STORE })
    return json({ ok: true, alerted: await alertHungRequests(hangSummary(state), state.count) }, { headers: NO_STORE })
  }
  if (body?.kind === 'checkout') {
    if (!state || state.count < CHECKOUT_REFUSAL_THRESHOLD || state.successes > 0) return json({ error: 'Nothing to report' }, { status: 400, headers: NO_STORE })
    return json({ ok: true, alerted: await alertCheckoutRefusals(checkoutRefusalSummary(state), state.count) }, { headers: NO_STORE })
  }
  return json({ error: 'Unknown kind' }, { status: 400, headers: NO_STORE })
}
