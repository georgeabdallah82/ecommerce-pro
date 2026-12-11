import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { discountLimitFor, getDiscountLimit, priceCart } from '@/lib/pos'

// The till checks its cart here before taking payment, and when it brings back a cart saved in its browser: today's
// prices and names, what is still for sale, what is on the shelf, and the totals, all worked out on the server.
// Nothing is written.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const priced = await priceCart(body?.lines, body?.discount, { canDiscount: hasPermission(cashier, 'pos.discount'), discountLimit: discountLimitFor(cashier, await getDiscountLimit()) })
    return json(priced, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to check the cart', 400, NO_STORE) }
}
