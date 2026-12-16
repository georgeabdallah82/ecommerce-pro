import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { posHistory, type HistoryKind } from '@/lib/pos-history'

// Admin › POS: closed invoices, closed returns, payments and the manager activity log over any dates
// (lib/pos-history.ts). Read only; reports.view.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    await requirePermission('reports.view')
    const p = new URL(req.url).searchParams
    const get = (k: string) => (p.get(k) || '').slice(0, 120)
    const data = await posHistory(get('list') as HistoryKind, { from: get('from'), to: get('to'), cashier: get('cashier'), register: get('register'), method: get('method'), kind: get('type'), q: get('q') })
    return json(data, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the list', 400, NO_STORE) }
}
