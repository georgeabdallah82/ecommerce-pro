import { requirePermission } from '@/lib/auth'
import { getStoreCurrency } from '@/lib/store-currency'
import BulkPrices from '@/components/bulk-prices'
import { db } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// Products > Change prices (lib/bulk-prices.ts).
export default async function ChangePricesPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  await requirePermission('products.manage')
  // ?ids=a,b: the products chosen on the Products list.
  const ids = String((await searchParams).ids || '').split(',').map(id => id.trim()).filter(id => /^[A-Za-z0-9_-]{1,40}$/.test(id)).slice(0, 200)
  const found = ids.length ? await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []
  const preset = ids.map(id => found.find(p => p.id === id)).filter((p): p is { id: string; name: string } => !!p)
  return <BulkPrices currency={await getStoreCurrency()} preset={preset} />
}
