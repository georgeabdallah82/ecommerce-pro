import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { bundlesOverview } from '@/lib/bundles'

const noStore = { 'Cache-Control': 'private, no-store' }

// Admin > Products > Bundles for the Android app: each bundle with its items' names and prices today and whether the
// store shows it (lib/bundles.ts bundlesOverview). Read only (products.view); saving goes through PUT /api/admin/bundles.
export async function GET() {
  try {
    await requirePermission('products.view')
    return json(await bundlesOverview(), { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load bundles', 400, noStore) }
}
