import { requirePermission } from '@/lib/auth'
import AdminFixedAssets from '@/components/admin-fixed-assets'

export const dynamic = 'force-dynamic'

// Admin > Finance > Fixed assets (docs/erp-budgets-assets-2026-12.md). Loads from /api/admin/fixed-assets.
export default async function FixedAssetsPage() {
  await requirePermission('accounting.view')
  return <AdminFixedAssets />
}
