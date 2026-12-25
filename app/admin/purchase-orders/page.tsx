import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import PurchaseOrdersList from '@/components/purchase-orders-list'

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermission('purchaseOrders.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/purchase-orders', await searchParams)
  const rows = await db.purchaseOrder.findMany({ include: { items: true, location: true }, orderBy: { createdAt: 'desc' }, take: 200 })
  return <PurchaseOrdersList key={filtersQuery('/admin/purchase-orders', filters)} filters={filters} initial={JSON.parse(JSON.stringify(rows))} canManage={hasPermission(user, 'purchaseOrders.manage')} />
}
