import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import InventoryAdminPro from '@/components/inventory-admin-pro'

export default async function Inventory({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermission('inventory.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/inventory', await searchParams)
  const [rows, locations] = await Promise.all([
    db.inventoryItem.findMany({
      include: {
        product: { include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } },
        variant: true,
        location: true,
        movements: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
      orderBy: [{ quantity: 'asc' }, { id: 'asc' }],
    }),
    db.storeLocation.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
  ])
  return <InventoryAdminPro key={filtersQuery('/admin/inventory', filters)} filters={filters} initial={JSON.parse(JSON.stringify(rows))} locations={JSON.parse(JSON.stringify(locations))} canManage={hasPermission(user, 'inventory.manage')} />
}
