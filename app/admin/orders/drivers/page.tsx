import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getStoreIdentity } from '@/lib/store-identity'
import { getStoreTimezone } from '@/lib/store-timezone'
import { driverRows } from '@/lib/delivery-overview'
import DriversAdmin from '@/components/drivers-admin'

export const dynamic = 'force-dynamic'

// Admin > Orders > Drivers (lib/drivers.ts): each driver's link, what they are carrying, and the
// cash they collected and still have to hand over (read in lib/delivery-overview.ts, shared with the staff app).
export default async function DriversPage() {
  const user = await requirePermission('orders.view')
  const [rows, store, timezone] = await Promise.all([driverRows(), getStoreIdentity(), getStoreTimezone()])
  return <DriversAdmin initial={rows} storeName={store.name} timezone={timezone} canManage={hasPermission(user, 'orders.manage')} />
}
