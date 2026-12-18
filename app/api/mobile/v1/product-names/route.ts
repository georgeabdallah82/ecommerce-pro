import { db } from '@/lib/prisma'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const noStore = { 'Cache-Control': 'private, no-store' }

// Names for the product and option ids on purchase orders and stock transfers, whose lines keep only the ids, for the
// Android app's lists. Read only; for staff who can see products, stock, purchase orders or transfers.
export async function GET(req: Request) {
  try {
    const user = await requireStaff()
    if (!['products.view', 'inventory.view', 'purchaseOrders.view', 'transfers.view'].some(p => hasPermission(user, p as any))) return json({ error: 'FORBIDDEN' }, { status: 403, headers: noStore })
    const ids = [...new Set((new URL(req.url).searchParams.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 300)
    if (!ids.length) return json({ products: {}, variants: {} }, { headers: noStore })
    const [products, variants] = await Promise.all([
      db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true } }),
      db.productVariant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true } }),
    ])
    return json({
      products: Object.fromEntries(products.map(p => [p.id, { name: p.name, sku: p.sku }])),
      variants: Object.fromEntries(variants.map(v => [v.id, { name: v.name, sku: v.sku }])),
    }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load names', 400, noStore) }
}
