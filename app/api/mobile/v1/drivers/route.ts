import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { driverRows } from '@/lib/delivery-overview'

const noStore = { 'Cache-Control': 'private, no-store' }

// Admin > Orders > Drivers for the Android app: the same rows as the web page (lib/delivery-overview.ts). Read only
// (orders.view); changes go through /api/admin/drivers, /api/admin/drivers/settle like the web page.
export async function GET() {
  try {
    await requirePermission('orders.view')
    return json({ drivers: await driverRows() }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load drivers', 400, noStore) }
}
