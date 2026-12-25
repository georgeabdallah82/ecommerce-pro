import { requirePermission } from '@/lib/auth'
import { customerTimeline, orderTimeline, supplierTimeline } from '@/lib/record-timeline'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One record's timeline (docs/admin-record-timeline-2026-12.md): ?type=order|customer|supplier&id=… (a supplier's
// id is its name). Each is behind the permission of the record's own page.
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const type = url.searchParams.get('type'), id = String(url.searchParams.get('id') || '').trim().slice(0, 80)
    if (!id) throw userError('Which record?', 400)
    if (type === 'order') {
      await requirePermission('orders.view')
      const entries = await orderTimeline(id)
      if (!entries) throw userError('Order not found.', 404)
      return json({ entries }, { headers: NO_STORE })
    }
    if (type === 'customer') {
      await requirePermission('customers.view')
      const entries = await customerTimeline(id)
      if (!entries) throw userError('Customer not found.', 404)
      return json({ entries }, { headers: NO_STORE })
    }
    if (type === 'supplier') {
      await requirePermission('payables.view')
      return json({ entries: await supplierTimeline(id) }, { headers: NO_STORE })
    }
    throw userError('Unknown record type.', 400)
  } catch (e) { return routeError(e, 'Could not load the timeline', 400, NO_STORE) }
}
