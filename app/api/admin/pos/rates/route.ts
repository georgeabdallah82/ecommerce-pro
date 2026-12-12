import { requirePermission, requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { currentRate, rateHistory, setRate } from '@/lib/pos-fx'

// Admin > Till: the LBP-per-USD rate (lib/pos-fx.ts). Setting it needs "Set the LBP exchange rate" (the owner by
// default). Every rate is kept; a new one never changes past sales.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    const user = await requireStaff()
    if (!hasPermission(user, 'settings.view') && !hasPermission(user, 'pos.rates')) return json({ error: 'FORBIDDEN' }, { status: 403 })
    return json({ current: await currentRate(), history: await rateHistory() }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load rates', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('pos.rates')
    const body = await req.json()
    const rate = await setRate(actor.id, body?.lbpPerUsd, { effectiveAt: body?.effectiveAt, note: body?.note })
    await audit(actor.id, 'pos.rate_set', 'PosExchangeRate', rate.id, { lbpPerUsd: rate.lbpPerUsd, effectiveAt: rate.effectiveAt })
    return json({ rate }, { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to set the rate', 400, NO_STORE) }
}
