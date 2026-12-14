import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { posDayReport } from '@/lib/pos-activity'

// Reports › POS › Day report (lib/pos-activity.ts): one day at the POS in full: every shift and drawer, every sale,
// return and cash movement, who approved what, rate changes, and the day in order. Read only; reports.view.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    await requirePermission('reports.view')
    const day = String(new URL(req.url).searchParams.get('date') || '')
    return json({ report: await posDayReport(day) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the day report', 400, NO_STORE) }
}
