import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { getStoreTimezone } from '@/lib/store-timezone'
import { getStoreIdentity } from '@/lib/store-identity'
import { OrdersAdminShopify } from '@/components/orders-admin-shopify'
import { orderCounts } from '@/lib/order-counts'
import { withRisk } from '@/lib/order-risk'
import { orderSummary } from '@/lib/order-summary'
import { publicUserSelect } from '@/lib/user-public'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'

export default async function Orders({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermission('orders.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/orders', await searchParams)
  const pageSize = 50
  const [total, rows, storeTimezone, store, counts, unfinishedCount] = await Promise.all([
    db.order.count(),
    db.order.findMany({ include: { user: { select: publicUserSelect }, items: true }, orderBy: { createdAt: 'desc' }, take: pageSize }),
    getStoreTimezone(),
    getStoreIdentity(),
    orderCounts().catch(() => ({})),
    // Unfinished checkouts to follow up (app/admin/orders/unfinished): last 14 days, not yet messaged.
    db.abandonedCheckout.count({ where: { status: 'OPEN', whatsappAt: null, lastActivity: { gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) }, OR: [{ phone: { not: null } }, { email: { not: null } }] } }).catch(() => 0),
  ])
  // The four numbers above the list; the page still opens if they can't be read.
  const summary = await orderSummary(storeTimezone).catch(() => null)
  const initial = { rows: await withRisk(rows, store.country), total, page: 1, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), counts }
  return <OrdersAdminShopify key={filtersQuery('/admin/orders', filters)} filters={filters} initial={JSON.parse(JSON.stringify(initial))} canRefund={hasPermission(user, 'orders.refund')} storeTimezone={storeTimezone} storeName={store.name} unfinishedCount={unfinishedCount} storeCountry={store.country} summary={summary} />
}
