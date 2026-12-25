import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import CustomersAdmin from '@/components/customers-admin'

export default async function Customers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('customers.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/customers', await searchParams)
  const [total, active, disabled, rows] = await Promise.all([
    db.user.count({ where: { role: 'CUSTOMER' } }),
    db.user.count({ where: { role: 'CUSTOMER', isActive: true } }),
    db.user.count({ where: { role: 'CUSTOMER', isActive: false } }),
    db.user.findMany({
      where: { role: 'CUSTOMER' },
      select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true, lastLoginAt: true, _count: { select: { orders: true, reviews: true } } },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
  ])
  return <CustomersAdmin key={filtersQuery('/admin/customers', filters)} filters={filters} initial={{ rows, total, active, disabled, page: 1, pages: Math.max(1, Math.ceil(total / 25)), pageSize: 25 }} />
}
