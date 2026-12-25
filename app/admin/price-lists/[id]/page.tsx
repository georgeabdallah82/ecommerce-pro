import { requirePermission } from '@/lib/auth'
import { AdminPriceList } from '@/components/admin-price-lists'

export const dynamic = 'force-dynamic'

// One price list: its prices and who gets it (docs/price-lists-2026-12.md).
export default async function PriceListPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('priceLists.view')
  const { id } = await params
  return <AdminPriceList id={id} />
}
