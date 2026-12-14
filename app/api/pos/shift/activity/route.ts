import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { activeShift } from '@/lib/pos-shift'
import { myActivity } from '@/lib/pos-activity'

// "My shift" at the POS (lib/pos-activity.ts): the signed-in cashier's own sales, returns and cash movements, for the
// shift that is open now or for all their shifts today. Only their own; no customer details; no expected cash, so the
// drawer is still counted blind when the shift ends.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const scope = new URL(req.url).searchParams.get('scope') === 'today' ? 'today' : 'shift'
    const shift = await activeShift(cashier.id)
    return json(await myActivity(cashier.id, scope, shift?.id ?? null), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load your sales', 400, NO_STORE) }
}
