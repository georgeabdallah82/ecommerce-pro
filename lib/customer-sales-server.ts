import { db } from '@/lib/prisma'
import { getStoreCurrency } from '@/lib/store-currency'
import { reportRows, REPORT_ORDER_CAP } from '@/lib/admin-list'
import { customerKey, customerSales, type CsPerson } from '@/lib/customer-sales'
import { loadReceivables } from '@/lib/receivables-server'

const REFUNDED = new Set(['refunded', 'partially_refunded'])
const INVOICE_CAP = 20000

// Reads what lib/customer-sales.ts adds up, for Reports > Customers (docs/sales-by-customer-2026-12.md).
export async function customerSalesReport(range: { since: Date; until: Date }) {
  const [orderRows, invoiceRows, credits, currency] = await Promise.all([
    db.order.findMany({
      where: { createdAt: { gte: range.since, lt: range.until } },
      select: { userId: true, email: true, status: true, currency: true, grandTotal: true, createdAt: true, paymentTransactions: { select: { status: true, amount: true } } },
      take: REPORT_ORDER_CAP + 1,
    }),
    db.customerInvoice.findMany({ where: { issuedOn: { gte: range.since, lt: range.until } }, select: { userId: true, currency: true, total: true, issuedOn: true, voidedAt: true }, take: INVOICE_CAP + 1 }),
    db.creditNote.findMany({ where: { issuedOn: { gte: range.since, lt: range.until } }, select: { userId: true, currency: true, total: true, issuedOn: true }, take: INVOICE_CAP }),
    getStoreCurrency(),
  ])
  // A report that cannot read every row is refused, not cut: its totals would be wrong.
  const orders = reportRows(orderRows, REPORT_ORDER_CAP, 'This period has more orders than the report can read. Choose fewer days.')
  const invoices = reportRows(invoiceRows, INVOICE_CAP, 'This period has more invoices than the report can read. Choose fewer days.')

  const userIds = [...new Set([...orders.map(o => o.userId), ...invoices.map(i => i.userId), ...credits.map(c => c.userId)].filter((x): x is string => !!x))]
  const guestEmails = [...new Set(orders.filter(o => !o.userId && o.email.trim()).map(o => o.email.trim().toLowerCase()))]
  const [users, firstOrders, firstGuestOrders, firstInvoices, receivables] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, phone: true } }) : [],
    // The first sale ever, to tell new customers from returning ones.
    userIds.length ? db.order.groupBy({ by: ['userId'], where: { userId: { in: userIds }, status: { not: 'CANCELLED' } }, _min: { createdAt: true } }) : [],
    guestEmails.length ? db.order.groupBy({ by: ['email'], where: { userId: null, email: { in: guestEmails, mode: 'insensitive' }, status: { not: 'CANCELLED' } }, _min: { createdAt: true } }) : [],
    userIds.length ? db.customerInvoice.groupBy({ by: ['userId'], where: { userId: { in: userIds }, voidedAt: null }, _min: { issuedOn: true } }) : [],
    loadReceivables(),
  ])
  const people = new Map<string, CsPerson>(users.map(u => [u.id, { name: u.name, email: u.email, phone: u.phone }]))
  const firstEver = new Map<string, Date>()
  const earliest = (key: string, d: Date | null | undefined) => { if (d && (!firstEver.has(key) || d < firstEver.get(key)!)) firstEver.set(key, d) }
  for (const r of firstOrders) if (r.userId) earliest(`u:${r.userId}`, r._min.createdAt)
  for (const r of firstGuestOrders) earliest(customerKey({ userId: null, email: r.email }), r._min.createdAt)
  for (const r of firstInvoices) earliest(`u:${r.userId}`, r._min.issuedOn)

  return customerSales({
    currency,
    orders: orders.map(o => ({ ...o, refunded: o.paymentTransactions.filter(t => REFUNDED.has(t.status)).reduce((n, t) => n + t.amount, 0) })),
    invoices, credits, people, firstEver,
    owes: new Map(receivables.rows.map(r => [r.userId, r.owed])),
    since: range.since,
  })
}
