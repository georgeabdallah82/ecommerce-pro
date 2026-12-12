import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { reportRange } from '@/lib/profit'
import { tillReport } from '@/lib/pos-report'

// Reports › Till (lib/pos-report.ts): the shop's sales, refunds, profit, payment methods, cashiers, registers, busy
// hours and products over a date range, with the online store to compare. Read only; reports.view.
export async function GET(req: Request) {
  try {
    await requirePermission('reports.view')
    const range = reportRange(new URL(req.url).searchParams, new Date())
    const report = await tillReport(range)
    return json({ range: { since: range.since.toISOString(), until: range.until.toISOString(), days: range.days }, report }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return routeError(e, 'Unable to load the till report', 400) }
}
