import { requirePermission } from '@/lib/auth'
import AdminPriceLists from '@/components/admin-price-lists'

export const dynamic = 'force-dynamic'

// Admin > Customers > Price lists (docs/price-lists-2026-12.md). Loads from /api/admin/price-lists.
export default async function PriceListsPage() {
  await requirePermission('priceLists.view')
  return <AdminPriceLists />
}
