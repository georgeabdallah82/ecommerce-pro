import { requirePermission } from '@/lib/auth'
import AdminStockTakes from '@/components/admin-stock-takes'

export const dynamic = 'force-dynamic'

// Inventory > Stock takes (docs/erp-stock-control-2026-12.md). Loads from /api/admin/stock-control.
export default async function StockTakesPage() {
  await requirePermission('inventory.view')
  return <AdminStockTakes />
}
