import { requirePermission } from '@/lib/auth'
import { filtersQuery, readFilters } from '@/lib/admin-saved-views'
import AdminReceivables from '@/components/admin-receivables'

export const dynamic = 'force-dynamic'

// Admin > Finance > Customer accounts (docs/erp-receivables-2026-12.md). Loads from /api/admin/receivables.
export default async function ReceivablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('receivables.view')
  // Filters from the address (a saved view or a shared link: lib/admin-saved-views.ts).
  const filters = readFilters('/admin/receivables', await searchParams)
  return <AdminReceivables key={filtersQuery('/admin/receivables', filters)} filters={filters} />
}
