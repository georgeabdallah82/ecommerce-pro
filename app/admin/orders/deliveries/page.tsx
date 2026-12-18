import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getStoreIdentity } from '@/lib/store-identity'
import { deliverySheetData } from '@/lib/delivery-overview'
import DeliverySheet from '@/components/delivery-sheet'

// Admin > Orders > Delivery sheet: today's run for the driver (read in lib/delivery-overview.ts, shared with the staff app).
export default async function DeliverySheetPage() {
  const user = await requirePermission('orders.view')
  const [sheet, store] = await Promise.all([deliverySheetData(), getStoreIdentity()])
  return <DeliverySheet
    initial={JSON.parse(JSON.stringify(sheet.orders))}
    deliveredToday={JSON.parse(JSON.stringify(sheet.deliveredToday))}
    areaOrder={sheet.areaOrder}
    dayLabel={sheet.dayLabel}
    storeName={store.name}
    storeCountry={store.country}
    canManage={hasPermission(user, 'orders.manage')}
    drivers={sheet.drivers}
  />
}
