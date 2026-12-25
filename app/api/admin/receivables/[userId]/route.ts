import { statementStatusFor } from '@/lib/monthly-statements'
import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { csvCell } from '@/lib/csv'
import { customerStatement } from '@/lib/receivables-server'
import { reminderStatusFor } from '@/lib/receivables-reminders'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One customer's statement (docs/erp-receivables-2026-12.md): open charges with due dates, invoices, every entry.
// ?format=csv downloads the entries (cells that a spreadsheet would run as a formula are made plain, lib/csv.ts).
export async function GET(req: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const user = await requirePermission('receivables.view')
    const { userId } = await params
    const s = await customerStatement(userId)
    if (new URL(req.url).searchParams.get('format') === 'csv') {
      const rows = [['Date', 'Type', 'Invoice', 'Order', 'Note', 'Amount', 'Balance'], ...[...s.ledger].reverse().map(e => [e.at.slice(0, 10), e.type, e.invoiceNumber ?? '', e.orderNumber ?? '', e.note ?? '', (e.amount / 100).toFixed(2), (e.balance / 100).toFixed(2)])]
      const body = rows.map(r => r.map(csvCell).join(',')).join('\r\n')
      const name = `statement-${s.customer.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'customer'}.csv`
      return new Response(body, { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` } })
    }
    return json({ ...s, autoReminders: await reminderStatusFor(s.customer.id), monthlyStatements: await statementStatusFor(s.customer.id), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load the statement', 400, NO_STORE)
  }
}
