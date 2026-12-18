import { db } from '@/lib/prisma'
import { getStoreTimezone } from '@/lib/store-timezone'
import { getThemeState } from '@/lib/theme'
import { parseDeliveryAreas } from '@/lib/storefront-market'
import { storeDayKey } from '@/lib/daily-summary'
import { toCollect } from '@/lib/delivery-sheet'
import { siteUrl } from '@/lib/seo'

// What Admin > Orders > Delivery sheet and Admin > Orders > Drivers show, read once here for the web pages and the
// staff app's endpoints (app/api/mobile/v1/deliveries, app/api/mobile/v1/drivers) so both always agree.

export const SHEET_ORDER_SELECT = {
  id: true, orderNumber: true, status: true, paymentMethod: true, paymentStatus: true, grandTotal: true, currency: true,
  phone: true, email: true, shippingAddressJson: true, shippingMethod: true, createdAt: true, driverId: true,
  user: { select: { name: true } },
  items: { select: { name: true, quantity: true, variant: { select: { name: true } } } },
} as const

// The delivery sheet: orders still to deliver, the active drivers (with their links), what was delivered today
// (store time) and the delivery areas in the store's own order.
export async function deliverySheetData(now = new Date()) {
  const [orders, timezone, themeState, deliveredEvents, drivers] = await Promise.all([
    db.order.findMany({ where: { status: { in: ['CONFIRMED', 'PROCESSING', 'SHIPPED'] } }, select: SHEET_ORDER_SELECT, orderBy: { createdAt: 'asc' }, take: 300 }),
    getStoreTimezone(),
    getThemeState().catch(() => null),
    db.orderEvent.findMany({ where: { status: 'DELIVERED', createdAt: { gte: new Date(now.getTime() - 30 * 60 * 60 * 1000) } }, select: { orderId: true, createdAt: true } }),
    db.driver.findMany({ where: { active: true }, select: { id: true, name: true, phone: true, token: true }, orderBy: { createdAt: 'asc' } }),
  ])
  const today = storeDayKey(now, timezone)
  const deliveredIds = [...new Set(deliveredEvents.filter(e => storeDayKey(e.createdAt, timezone) === today).map(e => e.orderId))]
  const deliveredToday = deliveredIds.length
    ? await db.order.findMany({ where: { id: { in: deliveredIds }, status: 'DELIVERED' }, select: { id: true, orderNumber: true, paymentMethod: true, grandTotal: true, currency: true } })
    : []
  const areaOrder = parseDeliveryAreas((themeState?.theme as any)?.delivery?.areas).map(a => a.name)
  const dayLabel = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short' }).format(now)
  const site = siteUrl()
  return {
    orders, deliveredToday, areaOrder, dayLabel, timezone,
    drivers: drivers.map(d => ({ id: d.id, name: d.name, phone: d.phone || '', link: `${site}/driver/${d.token}` })),
  }
}

export type DriverRow = {
  id: string; name: string; phone: string; active: boolean; link: string; expiresAt: string | null
  outCount: number; outCollect: number
  cash: Array<{ id: string; orderNumber: string; amount: number; deliveredAt: string }>
  delivered30: number; currency: string
}

// Each driver: their link, the orders they are carrying, and the cash they collected and still have to hand over.
export async function driverRows(now = new Date()): Promise<DriverRow[]> {
  const [drivers, open, delivered30] = await Promise.all([
    db.driver.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'asc' }] }),
    db.order.findMany({
      where: { driverId: { not: null }, OR: [{ status: 'SHIPPED' }, { status: 'DELIVERED', cashCollected: { gt: 0 }, cashSettledAt: null }] },
      select: { id: true, orderNumber: true, driverId: true, status: true, paymentMethod: true, paymentStatus: true, grandTotal: true, currency: true, cashCollected: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
      take: 2000,
    }),
    db.order.groupBy({ by: ['driverId'], where: { driverId: { not: null }, status: 'DELIVERED', updatedAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } }, _count: { _all: true } }),
  ])
  const site = siteUrl()
  return drivers.map(d => {
    const mine = open.filter(o => o.driverId === d.id)
    const out = mine.filter(o => o.status === 'SHIPPED')
    const cash = mine.filter(o => o.status === 'DELIVERED')
    return {
      id: d.id, name: d.name, phone: d.phone || '', active: d.active, link: `${site}/driver/${d.token}`, expiresAt: d.tokenExpiresAt ? d.tokenExpiresAt.toISOString() : null,
      outCount: out.length, outCollect: out.reduce((sum, o) => sum + toCollect(o), 0),
      cash: cash.map(o => ({ id: o.id, orderNumber: o.orderNumber, amount: o.cashCollected || 0, deliveredAt: o.updatedAt.toISOString() })),
      delivered30: delivered30.find(g => g.driverId === d.id)?._count._all || 0,
      currency: mine[0]?.currency || 'USD',
    }
  })
}
