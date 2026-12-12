import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreTimezone } from '@/lib/store-timezone'
import { getStoreCurrency } from '@/lib/store-currency'
import { POS_CHANNEL } from '@/lib/pos-math'
import { computeTillReport } from '@/lib/pos-report-compute'

// Reports › Till (docs/pos-reports-2026-12.md): loads the till's sales and returns in a date range, and the online
// orders to compare with, then works the report out (lib/pos-report-compute.ts). Read only.
export const TILL_REPORT_CAP = 20000
const REFUNDED = new Set(['refunded', 'partially_refunded'])

export async function tillReport(range: { since: Date; until: Date }) {
  const when = { gte: range.since, lt: range.until }
  const [orders, returns, online, timezone, currency] = await Promise.all([
    db.order.findMany({ where: { channel: POS_CHANNEL, createdAt: when }, select: { id: true, createdAt: true, grandTotal: true, subtotal: true, discountTotal: true, cashierId: true, posShiftId: true, tendersJson: true, items: { select: { id: true, productId: true, name: true, quantity: true, totalPrice: true, unitCost: true } } }, orderBy: { createdAt: 'asc' }, take: TILL_REPORT_CAP + 1 }),
    db.returnRequest.findMany({ where: { cashierId: { not: null }, createdAt: when }, select: { createdAt: true, refundAmount: true, refundJson: true, cashierId: true, posShiftId: true, items: { select: { orderItemId: true, productId: true, quantity: true, condition: true } } }, take: TILL_REPORT_CAP + 1 }),
    db.order.findMany({ where: { OR: [{ channel: null }, { channel: { not: POS_CHANNEL } }], createdAt: when, status: { not: 'CANCELLED' } }, select: { grandTotal: true, paymentTransactions: { select: { status: true, amount: true } } }, take: TILL_REPORT_CAP + 1 }),
    getStoreTimezone(), getStoreCurrency(),
  ])
  // A report that cannot read every row is refused, not cut: its totals would be wrong.
  if (orders.length > TILL_REPORT_CAP || returns.length > TILL_REPORT_CAP || online.length > TILL_REPORT_CAP) throw userError('This period has more sales than the report can read. Choose fewer days.')
  const soldIds = [...new Set(returns.flatMap(r => r.items.map(i => i.orderItemId)))]
  const sold = soldIds.length ? await db.orderItem.findMany({ where: { id: { in: soldIds } }, select: { id: true, productId: true, unitPrice: true, unitCost: true } }) : []
  const productIds = [...new Set([...orders.flatMap(o => o.items.map(i => i.productId)), ...sold.map(i => i.productId)])]
  const shiftIds = [...new Set([...orders, ...returns].map(o => o.posShiftId).filter(Boolean) as string[])]
  const peopleIds = [...new Set([...orders, ...returns].map(o => o.cashierId).filter(Boolean) as string[])]
  const [costs, shifts, people] = await Promise.all([
    productIds.length ? db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, costPrice: true } }) : [],
    shiftIds.length ? db.posShift.findMany({ where: { id: { in: shiftIds } }, select: { id: true, register: { select: { name: true } } } }) : [],
    peopleIds.length ? db.user.findMany({ where: { id: { in: peopleIds } }, select: { id: true, name: true, email: true } }) : [],
  ])
  const report = computeTillReport(orders, returns, online.map(o => ({ grandTotal: o.grandTotal, refunded: o.paymentTransactions.filter(t => REFUNDED.has(t.status)).reduce((s, t) => s + t.amount, 0) })), {
    currentCost: new Map(costs.map(p => [p.id, p.costPrice])),
    soldItemCost: new Map(sold.map(i => [i.id, i.unitCost])),
    soldItemProduct: new Map(sold.map(i => [i.id, i.productId])),
    soldItemPrice: new Map(sold.map(i => [i.id, i.unitPrice])),
    people: new Map(people.map(u => [u.id, u.name?.trim() || u.email])),
    registers: new Map(shifts.map(s => [s.id, s.register.name])),
    timezone,
  })
  return { ...report, currency, timezone }
}
