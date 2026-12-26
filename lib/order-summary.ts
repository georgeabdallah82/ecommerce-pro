import { db } from '@/lib/prisma'
import { startOfStoreDay } from '@/lib/store-day'

export type { OrderSummary } from '@/lib/order-summary-shared'
import type { OrderSummary } from '@/lib/order-summary-shared'

const DAY = 86_400_000

export async function orderSummary(timezone: string, now = new Date()): Promise<OrderSummary> {
  const today = startOfStoreDay(now, timezone)
  const lastWeek = new Date(today.getTime() - 7 * DAY)
  const lastWeekNow = new Date(now.getTime() - 7 * DAY)
  const [oldest, late, cash, deliveredToday, deliveredLastWeek] = await Promise.all([
    db.order.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    db.order.count({ where: { status: { in: ['CONFIRMED', 'PROCESSING'] }, createdAt: { lt: today } } }),
    db.order.aggregate({ where: { status: 'SHIPPED', paymentMethod: 'COD', paymentStatus: { in: ['UNPAID', 'PENDING'] } }, _sum: { grandTotal: true } }),
    db.orderEvent.count({ where: { status: 'DELIVERED', createdAt: { gte: today } } }),
    db.orderEvent.count({ where: { status: 'DELIVERED', createdAt: { gte: lastWeek, lt: lastWeekNow } } }),
  ])
  return {
    oldestPendingAt: oldest?.createdAt ? new Date(oldest.createdAt).toISOString() : null,
    prepareFromBeforeToday: late,
    cashOut: Number(cash._sum.grandTotal || 0),
    deliveredToday,
    deliveredLastWeek,
  }
}

