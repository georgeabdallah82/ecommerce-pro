import { requirePermission } from '@/lib/auth'
import AdminExpiry from '@/components/admin-expiry'

export const dynamic = 'force-dynamic'

// Inventory > Batches & expiry (docs/erp-stock-control-2026-12.md). Loads from /api/admin/stock-control?view=batches.
export default async function ExpiryPage() {
  await requirePermission('inventory.view')
  return <AdminExpiry />
}
