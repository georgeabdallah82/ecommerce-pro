import { requirePermission } from '@/lib/auth'
import { AdminStockTake } from '@/components/admin-stock-takes'

export const dynamic = 'force-dynamic'

// One stock take: count, review, post (docs/erp-stock-control-2026-12.md).
export default async function StockTakePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('inventory.view')
  const { id } = await params
  return <AdminStockTake id={id} />
}
