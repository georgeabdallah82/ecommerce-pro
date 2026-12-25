import { routeError } from '@/lib/api-error'
import { requirePermission } from '@/lib/auth'
import { json } from '@/lib/utils'
import { reportRange } from '@/lib/profit'
import { customerSalesReport } from '@/lib/customer-sales-server'

// Reports > Customers (components/customer-sales-report.tsx, docs/sales-by-customer-2026-12.md). Read-only, and only
// when the tab is opened.
export async function GET(req: Request) {
  try {
    await requirePermission('reports.view')
    const range = reportRange(new URL(req.url).searchParams, new Date())
    const report = await customerSalesReport(range)
    return json({ range: { since: range.since.toISOString(), until: range.until.toISOString(), days: range.days }, ...report })
  } catch (e) { return routeError(e, 'Unable to load the customer report', 400) }
}
