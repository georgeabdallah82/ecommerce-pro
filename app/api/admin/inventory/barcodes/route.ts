import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { assignInStoreBarcodes } from '@/lib/barcodes'

// Products > Barcode stickers: give the chosen products and options with no barcode the shop's own codes
// (lib/barcodes.ts). Codes already set are never changed. Needs products.manage.
export async function POST(req: Request) {
  try {
    const actor = await requirePermission('products.manage')
    const body = await req.json().catch(() => ({}))
    const result = await assignInStoreBarcodes(body?.keys)
    if (result.assigned.length) await audit(actor.id, 'products.barcodes_assigned', 'Product', undefined, { count: result.assigned.length, codes: result.assigned.slice(0, 200).map(a => ({ productId: a.productId, variantId: a.variantId, code: a.code })) })
    return json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return routeError(e, 'The barcodes could not be given. Nothing was changed.', 400) }
}
