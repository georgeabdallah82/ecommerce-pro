import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { deliverySheetData } from '@/lib/delivery-overview'
import { addressParts, customerName, customerPhone, itemsSummary, mapsLink } from '@/lib/order-flow'
import { orderArea, toCollect } from '@/lib/delivery-sheet'

const noStore = { 'Cache-Control': 'private, no-store' }

// The delivery sheet (Admin > Orders > Delivery sheet) for the Android app: orders still to deliver with the
// address, what to collect and the driver, plus today's delivered orders. Read only (orders.view); the app gives
// orders to a driver through POST /api/admin/drivers/assign like the web page.
export async function GET() {
  try {
    await requirePermission('orders.view')
    const sheet = await deliverySheetData()
    const rank = (area: string) => { const i = sheet.areaOrder.indexOf(area); return i < 0 ? sheet.areaOrder.length : i }
    const orders = sheet.orders.map(o => ({
      id: o.id, orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus,
      total: o.grandTotal, collect: toCollect(o), currency: o.currency, driverId: o.driverId,
      area: orderArea(o), address: addressParts(o).join(', '), customer: customerName(o), phone: customerPhone(o) || '',
      items: itemsSummary(o), mapsUrl: mapsLink(o) || null, createdAt: o.createdAt.toISOString(),
    })).sort((a, b) => rank(a.area) - rank(b.area) || a.area.localeCompare(b.area))
    return json({
      dayLabel: sheet.dayLabel,
      orders,
      drivers: sheet.drivers.map(d => ({ id: d.id, name: d.name, phone: d.phone })),
      deliveredToday: sheet.deliveredToday.map(o => ({ id: o.id, orderNumber: o.orderNumber, total: o.grandTotal, collect: o.paymentMethod === 'COD' ? o.grandTotal : 0, currency: o.currency })),
    }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load deliveries', 400, noStore) }
}
