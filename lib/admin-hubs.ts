import { OrderStatus } from '@prisma/client'
import { db } from '@/lib/prisma'
import { money } from '@/lib/config'
import { getStoreCurrency } from '@/lib/store-currency'
import { loadReceivables } from '@/lib/receivables-server'
import { loadPayables } from '@/lib/payables-server'
import { allocateAll, utcDay } from '@/lib/payables'
import { visitorCounts } from '@/lib/visitor-report'
import type { Permission } from '@/lib/permissions'
import type { AdminAreaId } from '@/lib/admin-areas'

// Each area's home page (docs/admin-redesign-2026-12.md): its key numbers and what needs doing, from the shop's own
// records. Every number is behind the permission of the page it links to, and none can break the page: a figure that
// can't be read is left out.

export type HubFigure = { label: string; value: string; href: string; tone?: 'warn' | 'danger' | 'ok'; hint?: string }
export type HubTodo = { count: number; text: string; href: string }
export type Hub = { intro: string; figures: HubFigure[]; todos: HubTodo[] }

export const HUB_INTRO: Record<Exclude<AdminAreaId, 'home'>, string> = {
  sell: 'Orders to confirm, prepare and deliver, returns, and the shop counter.',
  stock: 'Your catalog, what is in stock, what to buy, and from whom.',
  money: 'What customers owe you, what you owe, salaries, and the books.',
  customers: 'The people who buy from you, their prices, and what they are saying.',
  marketing: 'Offers, campaigns and loyalty that bring customers back.',
  website: 'How your online store looks and what it says.',
  insights: 'How the shop is doing: sales, visitors and what people search for.',
  settings: 'How the shop runs, who can do what, and its health.',
}

type Can = (p: Permission) => boolean
const DAY = 86_400_000
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
// A figure that fails to load is left out; the rest of the page still shows.
async function safe<T>(fn: () => Promise<T>): Promise<T | null> { try { return await fn() } catch (e) { console.error('[hub] could not load a figure', e); return null } }

export async function loadHub(area: Exclude<AdminAreaId, 'home'>, can: Can, now = new Date()): Promise<Hub> {
  const figures: HubFigure[] = [], todos: HubTodo[] = []
  const todo = (count: number | null | undefined, text: string, href: string) => { if (count && count > 0) todos.push({ count, text, href }) }
  const currency = await getStoreCurrency()
  const m = (cents: number) => money(cents, currency)

  if (area === 'sell') {
    if (can('orders.view')) {
      const r = await safe(async () => {
        const dayStart = new Date(utcDay(now))
        const [toConfirm, toPrepare, delivering, today] = await Promise.all([
          db.order.count({ where: { status: OrderStatus.PENDING } }),
          db.order.count({ where: { status: { in: [OrderStatus.CONFIRMED, OrderStatus.PROCESSING] } } }),
          db.order.count({ where: { status: OrderStatus.SHIPPED } }),
          db.order.aggregate({ where: { createdAt: { gte: dayStart }, status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] } }, _sum: { grandTotal: true }, _count: true }),
        ])
        return { toConfirm, toPrepare, delivering, today }
      })
      if (r) {
        figures.push({ label: 'Sales today', value: m(r.today._sum.grandTotal ?? 0), hint: plural(r.today._count, 'order'), href: '/admin/orders' })
        figures.push({ label: 'To confirm', value: String(r.toConfirm), href: '/admin/orders?view=action', tone: r.toConfirm ? 'warn' : undefined })
        figures.push({ label: 'To prepare', value: String(r.toPrepare), href: '/admin/orders?view=prepare' })
        figures.push({ label: 'Out for delivery', value: String(r.delivering), href: '/admin/orders/drivers' })
        todo(r.toConfirm, `${r.toConfirm === 1 ? 'order' : 'orders'} to confirm with the customer`, '/admin/orders?view=action')
        todo(r.toPrepare, `${r.toPrepare === 1 ? 'order' : 'orders'} to prepare`, '/admin/orders?view=prepare')
      }
    }
    if (can('returns.view')) {
      const open = await safe(() => db.returnRequest.count({ where: { status: { in: ['REQUESTED', 'APPROVED', 'RECEIVED'] } } }))
      if (open !== null) { figures.push({ label: 'Open returns', value: String(open), href: '/admin/returns' }); todo(open, `${open === 1 ? 'return' : 'returns'} waiting to be finished`, '/admin/returns') }
    }
  }

  if (area === 'stock') {
    if (can('inventory.view')) {
      const r = await safe(async () => {
        const [low, out, expiring] = await Promise.all([
          db.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM "InventoryItem" i WHERE i.quantity - i.reserved <= i."lowStockThreshold"`,
          db.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM "InventoryItem" i WHERE i.quantity - i.reserved <= 0`,
          db.stockBatch.count({ where: { closedAt: null, expiresOn: { not: null, lte: new Date(now.getTime() + 30 * DAY) } } }),
        ])
        return { low: Number(low[0]?.count ?? 0), out: Number(out[0]?.count ?? 0), expiring }
      })
      if (r) {
        figures.push({ label: 'Low on stock', value: String(r.low), href: '/admin/inventory/reorder', tone: r.low ? 'warn' : undefined })
        figures.push({ label: 'Sold out', value: String(r.out), href: '/admin/inventory?stock=OUT', tone: r.out ? 'danger' : undefined })
        figures.push({ label: 'Batches expiring in 30 days', value: String(r.expiring), href: '/admin/inventory/expiry', tone: r.expiring ? 'warn' : undefined })
        todo(r.low, `${r.low === 1 ? 'product is' : 'products are'} low: see what to reorder`, '/admin/inventory/reorder')
        todo(r.expiring, `${r.expiring === 1 ? 'batch expires' : 'batches expire'} within 30 days`, '/admin/inventory/expiry')
      }
    }
    if (can('purchaseOrders.view')) {
      const r = await safe(async () => ({
        drafts: await db.purchaseOrder.count({ where: { status: 'DRAFT' } }),
        coming: await db.purchaseOrder.count({ where: { status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] } } }),
      }))
      if (r) {
        figures.push({ label: 'Purchase orders on the way', value: String(r.coming), href: '/admin/purchase-orders' })
        todo(r.drafts, `draft purchase ${r.drafts === 1 ? 'order' : 'orders'} to check and order`, '/admin/purchase-orders?status=DRAFT')
        todo(r.coming, `purchase ${r.coming === 1 ? 'order' : 'orders'} to receive`, '/admin/purchase-orders')
      }
    }
  }

  if (area === 'money') {
    if (can('receivables.view')) {
      const r = await safe(async () => ({ rec: await loadReceivables(now), proofs: await db.invoicePaymentProof.count({ where: { status: 'waiting' } }) }))
      if (r) {
        figures.push({ label: 'Customers owe you', value: m(r.rec.totals.owed), hint: plural(r.rec.totals.customers, 'customer'), href: '/admin/receivables' })
        figures.push({ label: 'Overdue from customers', value: m(r.rec.totals.overdue), href: '/admin/receivables?show=overdue', tone: r.rec.totals.overdue ? 'danger' : undefined })
        todo(r.proofs, `transfer ${r.proofs === 1 ? 'receipt' : 'receipts'} to check`, '/admin/receivables')
        todo(r.rec.totals.overdueCustomers, `${r.rec.totals.overdueCustomers === 1 ? 'customer is' : 'customers are'} late paying`, '/admin/receivables?show=overdue')
      }
    }
    if (can('payables.view')) {
      const r = await safe(async () => {
        const p = await loadPayables()
        const { bills, suppliers } = allocateAll(p.bills, p.payments, now)
        const soon = utcDay(now) + 7 * DAY
        let dueSoon = 0, dueSoonCount = 0
        for (const b of p.bills) { const st = bills.get(b.id); if (st && st.open > 0 && st.daysOverdue === 0 && utcDay(b.dueOn) <= soon) { dueSoon += st.open; dueSoonCount += 1 } }
        const mine = suppliers.filter(s => s.currency === currency)
        return { owed: mine.reduce((n, s) => n + s.owed, 0), overdue: mine.reduce((n, s) => n + s.overdue, 0), dueSoon, dueSoonCount }
      })
      if (r) {
        figures.push({ label: 'You owe suppliers', value: m(r.owed), href: '/admin/payables' })
        figures.push({ label: 'Due in the next 7 days', value: m(r.dueSoon), href: '/admin/payables', tone: r.overdue ? 'danger' : undefined, hint: r.overdue ? `${m(r.overdue)} already late` : undefined })
        todo(r.dueSoonCount, `supplier ${r.dueSoonCount === 1 ? 'bill is' : 'bills are'} due within 7 days`, '/admin/payables?tab=bills')
      }
    }
    if (can('payroll.view')) {
      const drafts = await safe(() => db.payrollRun.count({ where: { status: 'DRAFT' } }))
      todo(drafts, `draft ${drafts === 1 ? 'payroll' : 'payrolls'} to pay`, '/admin/payroll')
    }
  }

  if (area === 'customers') {
    if (can('customers.view')) {
      const r = await safe(async () => {
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
        const [total, fresh, wholesale] = await Promise.all([
          db.user.count({ where: { role: 'CUSTOMER' } }),
          db.user.count({ where: { role: 'CUSTOMER', createdAt: { gte: monthStart } } }),
          db.wholesaleInquiry.count({ where: { status: 'NEW' } }),
        ])
        return { total, fresh, wholesale }
      })
      if (r) {
        figures.push({ label: 'Customers', value: r.total.toLocaleString('en-US'), href: '/admin/customers' })
        figures.push({ label: 'New this month', value: r.fresh.toLocaleString('en-US'), href: '/admin/customers', tone: r.fresh ? 'ok' : undefined })
        todo(r.wholesale, `new wholesale ${r.wholesale === 1 ? 'inquiry' : 'inquiries'} to answer`, '/admin/wholesale')
      }
    }
    if (can('reviews.view')) {
      const r = await safe(async () => ({ reviews: await db.review.count({ where: { approved: false } }), questions: await db.productQuestion.count({ where: { answeredAt: null } }) }))
      if (r) {
        figures.push({ label: 'Reviews to approve', value: String(r.reviews), href: '/admin/reviews?tab=pending', tone: r.reviews ? 'warn' : undefined })
        todo(r.reviews, `${r.reviews === 1 ? 'review' : 'reviews'} to approve`, '/admin/reviews?tab=pending')
        todo(r.questions, `${r.questions === 1 ? 'question' : 'questions'} to answer`, '/admin/questions')
      }
    }
  }

  if (area === 'marketing' && can('coupons.view')) {
    const r = await safe(async () => {
      const active = { isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }
      const [live, ending] = await Promise.all([
        db.coupon.count({ where: active }),
        db.coupon.count({ where: { isActive: true, expiresAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY) } } }),
      ])
      return { live, ending }
    })
    if (r) {
      figures.push({ label: 'Discounts running', value: String(r.live), href: '/admin/coupons' })
      figures.push({ label: 'Ending this week', value: String(r.ending), href: '/admin/coupons', tone: r.ending ? 'warn' : undefined })
      todo(r.ending, `${r.ending === 1 ? 'discount ends' : 'discounts end'} within 7 days`, '/admin/coupons')
    }
  }

  if (area === 'website' && can('content.view')) {
    const r = await safe(async () => ({
      pages: await db.page.count({ where: { status: 'PUBLISHED' } }), draftPages: await db.page.count({ where: { status: 'DRAFT' } }),
      posts: await db.blogPost.count({ where: { status: 'PUBLISHED' } }), draftPosts: await db.blogPost.count({ where: { status: 'DRAFT' } }),
    }))
    if (r) {
      figures.push({ label: 'Pages live', value: String(r.pages), href: '/admin/online-store/pages' })
      figures.push({ label: 'Blog posts live', value: String(r.posts), href: '/admin/online-store/blog' })
      todo(r.draftPages, `draft ${r.draftPages === 1 ? 'page' : 'pages'} not published yet`, '/admin/online-store/pages')
      todo(r.draftPosts, `draft blog ${r.draftPosts === 1 ? 'post' : 'posts'} not published yet`, '/admin/online-store/blog')
    }
  }

  if (area === 'insights' && can('reports.view')) {
    const r = await safe(async () => {
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      const [visitors, month] = await Promise.all([
        visitorCounts(now),
        db.order.aggregate({ where: { createdAt: { gte: monthStart }, status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] } }, _sum: { grandTotal: true }, _count: true }),
      ])
      return { visitors, month }
    })
    if (r) {
      figures.push({ label: 'Sales this month', value: m(r.month._sum.grandTotal ?? 0), hint: plural(r.month._count, 'order'), href: '/admin/reports' })
      figures.push({ label: 'Visitors now', value: String(r.visitors.online), href: '/admin/live-visitors', tone: r.visitors.online ? 'ok' : undefined })
      figures.push({ label: 'Visitors today', value: r.visitors.today.toLocaleString('en-US'), href: '/admin/live-visitors' })
    }
  }

  if (area === 'settings') {
    if (can('users.view')) {
      const staff = await safe(() => db.user.count({ where: { role: { not: 'CUSTOMER' }, isActive: true } }))
      if (staff !== null) figures.push({ label: 'Staff accounts', value: String(staff), href: '/admin/users' })
    }
    if (can('activity.view')) {
      const today = await safe(() => db.auditLog.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY) } } }))
      if (today !== null) figures.push({ label: 'Changes in the last day', value: today.toLocaleString('en-US'), href: '/admin/activity' })
    }
  }

  return { intro: HUB_INTRO[area], figures, todos }
}
