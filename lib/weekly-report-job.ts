import { OrderStatus } from '@prisma/client'
import { db } from '@/lib/prisma'
import { config, money } from '@/lib/config'
import { getStoreTimezone } from '@/lib/store-timezone'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { sendWeeklyReportEmail } from '@/lib/email'
import { internationalPhone } from '@/lib/phone'
import { storeDayKey } from '@/lib/daily-summary'
import { WEEKLY_REPORT_KEY, WEEKLY_REPORT_LAST, change, isMonday, weekLabel, weekRanges, weeklyFacts } from '@/lib/weekly-report'
import { getMediaBucket } from '@/lib/media-storage'
import { SERVER_ERRORS_KEY, parseServerErrors } from '@/lib/server-errors'
import { CHECKOUT_REFUSALS_KEY, HANGS_KEY, parseWatchState, sumDays, weeklyHealth, type WeeklyHealth } from '@/lib/production-watch'
import { SCHEDULED_JOBS } from '@/lib/order-alerts'
import { weekFinance } from '@/lib/weekly-finance-server'

// The week's "Store health" (lib/production-watch.ts): what the Worker counted in the media bucket (server errors,
// hung requests and refused tries to order, per UTC day, so a few hours of difference at the week's edges), and what
// the activity log, the orders and the message retries say. Each part is read on its own: one failing leaves its
// count at 0 rather than stopping the report.
async function weekHealth(now: Date, timezone: string, week: { from: string; to: string }): Promise<WeeklyHealth> {
  const inWeek = (date: Date) => { const key = storeDayKey(date, timezone); return key >= week.from && key <= week.to }
  const since = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000)
  const bucketDays = async (key: string, parse: (text: string) => { days?: Record<string, number> } | null) => {
    try {
      const bucket = await getMediaBucket()
      const object = bucket ? await bucket.get(key) : null
      return object ? sumDays(parse(await object.text())?.days, week.from, week.to) : 0
    } catch (error) {
      console.error('[weekly] could not read', key, error)
      return 0
    }
  }
  const [serverErrors, hungRequests, checkoutRefusals, logged, failedCards, waiting] = await Promise.all([
    bucketDays(SERVER_ERRORS_KEY, parseServerErrors),
    bucketDays(HANGS_KEY, parseWatchState),
    bucketDays(CHECKOUT_REFUSALS_KEY, parseWatchState),
    db.auditLog.findMany({ where: { createdAt: { gte: since }, action: { in: ['job.failed', 'checkout.failed', 'store.checkout_refusals', 'outbox.gave_up'] } }, select: { action: true, entityId: true, createdAt: true }, take: 5000 }).catch(() => []),
    db.order.findMany({ where: { createdAt: { gte: since }, paymentMethod: 'CARD', paymentStatus: 'FAILED' }, select: { createdAt: true }, take: 5000 }).catch(() => []),
    db.outboxMessage.count({ where: { status: 'pending' } }).catch(() => 0),
  ])
  const thisWeek = logged.filter(row => inWeek(row.createdAt))
  const count = (action: string) => thisWeek.filter(row => row.action === action).length
  const jobs = new Map<string, number>()
  for (const row of thisWeek) if (row.action === 'job.failed') { const name = SCHEDULED_JOBS[row.entityId || ''] || row.entityId || 'A job'; jobs.set(name, (jobs.get(name) || 0) + 1) }
  return weeklyHealth({
    serverErrors, hungRequests, checkoutRefusals,
    checkoutBlocked: count('store.checkout_refusals'),
    checkoutFailures: count('checkout.failed'),
    failedCardPayments: failedCards.filter(o => inWeek(o.createdAt)).length,
    jobFailures: [...jobs].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count),
    messagesGaveUp: count('outbox.gave_up'),
    messagesWaiting: waiting,
  })
}

// The weekly report (lib/weekly-report.ts): on Monday mornings, about the week that just ended.
export async function sendWeeklyReport(now: Date) {
  if ((await db.setting.findUnique({ where: { key: WEEKLY_REPORT_KEY } }))?.value === 'false') return { sent: false, note: 'Turned off in Settings' }
  const timezone = await getStoreTimezone()
  const today = storeDayKey(now, timezone)
  if (!isMonday(today)) return { sent: false, note: 'Not Monday' }
  const last = await db.setting.findUnique({ where: { key: WEEKLY_REPORT_LAST } })
  if (last?.value === today) return { sent: false, note: 'Already sent this week' }
  await db.setting.upsert({ where: { key: WEEKLY_REPORT_LAST }, update: { value: today }, create: { key: WEEKLY_REPORT_LAST, value: today } })

  const { week } = weekRanges(today)
  const since = new Date(now.getTime() - 16 * 24 * 60 * 60 * 1000)
  const [recent, older, currency, store, recipients, cash, stock, ads, health, finance] = await Promise.all([
    db.order.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, status: true, grandTotal: true, phone: true, shippingAddressJson: true, items: { select: { name: true, quantity: true, unitPrice: true } } }, take: 5000 }),
    db.order.findMany({ where: { createdAt: { lt: since }, status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] }, phone: { not: null } }, select: { phone: true }, take: 50000 }),
    getStoreCurrency(),
    getStoreIdentity(),
    db.setting.findMany({ where: { key: { in: ['notifications.summaryEmail', 'contact.email'] } }, select: { key: true, value: true } }),
    db.order.aggregate({ where: { cashCollected: { gt: 0 }, cashSettledAt: null }, _sum: { cashCollected: true } }),
    db.inventoryItem.findMany({ where: { lowStockThreshold: { gt: 0 }, product: { status: 'ACTIVE' } }, select: { quantity: true, reserved: true, lowStockThreshold: true }, take: 5000 }),
    db.adSpend.aggregate({ where: { date: { gte: new Date(`${week.from}T00:00:00Z`), lte: new Date(`${week.to}T00:00:00Z`) } }, _sum: { amount: true } }),
    weekHealth(now, timezone, week).catch(error => { console.error('[weekly] store health failed', error); return null }),
    // Money and stock to act on (docs/weekly-finance-alerts-2026-12.md).
    weekFinance(now).catch(error => { console.error('[weekly] money and stock failed', error); return null }),
  ])
  const area = (json: string | null) => { try { const a = JSON.parse(json || '{}') || {}; return String(a.region || a.city || '').trim() } catch { return '' } }
  const orders = recent.map(o => ({ dayKey: storeDayKey(o.createdAt, timezone), status: o.status, grandTotal: o.grandTotal, phone: o.phone, area: area(o.shippingAddressJson), items: o.items }))
  // Customers who had ordered before the week started (cancelled orders don't count).
  const earlier = new Set([
    ...older.map(o => internationalPhone(o.phone, store.country)),
    ...orders.filter(o => o.dayKey < week.from && o.status !== OrderStatus.CANCELLED && o.status !== OrderStatus.REFUNDED).map(o => internationalPhone(o.phone, store.country)),
  ].filter(Boolean))
  const facts = weeklyFacts(orders, today, earlier, store.country)
  const map = new Map(recipients.map(r => [r.key, r.value.trim()]))
  const to = map.get('notifications.summaryEmail') || map.get('contact.email') || config.supportEmail
  if (!to) return { sent: false, note: 'No email address for the report' }
  const label = weekLabel(facts.from, facts.to)
  const email = await sendWeeklyReportEmail(to, {
    subject: `${store.name ? `${store.name}: ` : ''}your week, ${facts.orders} order${facts.orders === 1 ? '' : 's'} · ${money(facts.sales, currency)}`,
    weekLabel: label, currency, facts,
    ordersChange: change(facts.orders, facts.previousOrders), salesChange: change(facts.sales, facts.previousSales),
    cashWithDrivers: cash._sum.cashCollected || 0,
    lowStock: stock.filter(i => i.quantity - i.reserved <= i.lowStockThreshold).length,
    adSpend: ads._sum.amount || 0,
    health,
    finance,
  })
  return { sent: !!email.sent, note: '' }
}
