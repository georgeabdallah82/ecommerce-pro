import { OrderStatus } from '@prisma/client'
import { db } from '@/lib/prisma'
import { sumCustomerSpend } from '@/lib/orders'

// Each customer row of Admin > Customers with what the list shows beside the account itself: money spent (net of
// refunds), the last order's date, tags, and what they owe on account (lib/receivables: + owes more, - owes less).
export async function hydrateCustomerRows<T extends { id: string }>(rows: T[]) {
  const ids = rows.map(row => row.id)
  // A plain SQL sum can't net out refunds (sumCustomerSpend needs each order's
  // paymentTransactions to do that -- see lib/orders.ts), so this fetches the orders
  // themselves rather than aggregating in the database.
  const spendOrders = (ids.length
    ? await db.order.findMany({ where: { userId: { in: ids }, status: { not: OrderStatus.CANCELLED } }, select: { userId: true, status: true, grandTotal: true, createdAt: true, paymentTransactions: { select: { status: true, amount: true } } } })
    : []) as { userId: string | null; status: OrderStatus; grandTotal: number; createdAt: Date; paymentTransactions: { status: string; amount: number }[] }[]
  const ordersByCustomer = new Map<string, typeof spendOrders>()
  for (const order of spendOrders) {
    if (!order.userId) continue
    const list = ordersByCustomer.get(order.userId) || []
    list.push(order)
    ordersByCustomer.set(order.userId, list)
  }
  const tagMembers = ids.length
    ? await db.customerTagMember.findMany({ where: { customerId: { in: ids } }, include: { tag: true } })
    : []
  const spendByCustomer = new Map(ids.map(id => [id, sumCustomerSpend(ordersByCustomer.get(id) || [])]))
  const tagsByCustomer = new Map<string, { id: string; value: string }[]>()
  for (const member of tagMembers as any[]) {
    if (!member.tag) continue
    const list = tagsByCustomer.get(member.customerId) || []
    list.push(member.tag)
    tagsByCustomer.set(member.customerId, list)
  }
  const balances = ids.length ? await db.customerAccountEntry.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _sum: { amount: true } }) : []
  const owesByCustomer = new Map(balances.map(b => [b.userId, Math.max(0, Number(b._sum.amount || 0))]))
  const lastOrderBy = new Map<string, string>()
  for (const order of spendOrders) if (order.userId) { const at = new Date(order.createdAt).toISOString(); if (!lastOrderBy.has(order.userId) || at > lastOrderBy.get(order.userId)!) lastOrderBy.set(order.userId, at) }
  return rows.map(row => ({ ...row, totalSpent: spendByCustomer.get(row.id) || 0, tags: tagsByCustomer.get(row.id) || [], lastOrderAt: lastOrderBy.get(row.id) || null, owes: owesByCustomer.get(row.id) || 0 }))
}

// The four numbers above the list.
export type CustomerSummary = { total: number; newThisMonth: number; newLastMonth: number; repeat: number; owing: number; owedTotal: number }
export async function customerSummary(now = new Date()): Promise<CustomerSummary> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const lastMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const lastMonthSameDay = new Date(lastMonthStart.getTime() + (now.getTime() - monthStart.getTime()))
  const [total, newThisMonth, newLastMonth, repeat, owing] = await Promise.all([
    db.user.count({ where: { role: 'CUSTOMER' } }),
    db.user.count({ where: { role: 'CUSTOMER', createdAt: { gte: monthStart } } }),
    db.user.count({ where: { role: 'CUSTOMER', createdAt: { gte: lastMonthStart, lt: lastMonthSameDay } } }),
    db.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM (SELECT "userId" FROM "Order" WHERE "userId" IS NOT NULL AND status <> 'CANCELLED' GROUP BY "userId" HAVING COUNT(*) > 1) t`,
    db.$queryRaw<{ n: number; total: number }[]>`SELECT COUNT(*)::int AS n, COALESCE(SUM(b), 0)::float8 AS total FROM (SELECT SUM(amount) AS b FROM "CustomerAccountEntry" GROUP BY "userId" HAVING SUM(amount) > 0) t`,
  ])
  return { total, newThisMonth, newLastMonth, repeat: Number(repeat[0]?.n || 0), owing: Number(owing[0]?.n || 0), owedTotal: Number(owing[0]?.total || 0) }
}
