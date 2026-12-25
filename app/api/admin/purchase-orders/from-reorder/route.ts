import { requirePermission } from '@/lib/auth'
import { createReorderDrafts } from '@/lib/reorder-po'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Inventory > What to reorder > "Draft purchase orders" (docs/reorder-purchase-orders-2026-12.md).
// POST { lines: [{ productId, variantId, quantity }], supplier? } creates one draft per supplier at the last cost paid.
export async function POST(req: Request) {
  try {
    const actor = await requirePermission('purchaseOrders.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    return json({ purchaseOrders: await createReorderDrafts(actor, { lines: body?.lines, supplier: body?.supplier }) }, { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to create the purchase orders', 400, NO_STORE) }
}
