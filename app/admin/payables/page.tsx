import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { SUPPLIERS_KEY, readSuppliers } from '@/lib/suppliers'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import AdminPayables from '@/components/admin-payables'

export const dynamic = 'force-dynamic'

// Admin > Finance > Supplier bills (docs/erp-payables-2026-12.md). The supplier list (Products > Suppliers) and the
// names on purchase orders fill the supplier box; the rest loads from /api/admin/payables.
export default async function PayablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('payables.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/payables', await searchParams)
  const [saved, orders] = await Promise.all([
    db.setting.findUnique({ where: { key: SUPPLIERS_KEY }, select: { value: true } }),
    db.purchaseOrder.findMany({ where: { supplierName: { not: null } }, select: { supplierName: true }, distinct: ['supplierName'], take: 500 }),
  ])
  const names = [...new Set([...readSuppliers(saved?.value).map(s => s.name), ...orders.map(o => String(o.supplierName || '').trim()).filter(Boolean)])]
  return <AdminPayables key={filtersQuery('/admin/payables', filters)} filters={filters} suppliersKnown={names} />
}
