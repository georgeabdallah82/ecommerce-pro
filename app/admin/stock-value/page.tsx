import { requirePermission } from '@/lib/auth'
import AdminStockValue from '@/components/admin-stock-value'

export const dynamic = 'force-dynamic'

// Admin > Finance > Stock value (docs/erp-stock-value-2026-12.md).
export default async function StockValuePage() {
  await requirePermission('reports.view')
  return <AdminStockValue />
}
