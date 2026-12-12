import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { discountLimitFor, getDiscountLimit, priceCart } from '@/lib/pos'
import { approverFor } from '@/lib/pos-approval'

// The POS checks its cart here before taking payment, and when it brings back a cart saved in its browser: today's
// prices and names, what is still for sale, what is on the shelf, and the totals, all worked out on the server.
// Nothing is written.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const opts = { canDiscount: hasPermission(cashier, 'pos.discount'), discountLimit: discountLimitFor(cashier, await getDiscountLimit()) }
    // A discount above the limit is priced only with a manager's approval (checked again when the sale is recorded).
    const priced = await priceCart(body?.lines, body?.discount, opts).catch(async (error: any) => {
      if (error?.code !== 'DISCOUNT_LIMIT' || (!body?.approval && !hasPermission(cashier, 'pos.approve'))) throw error
      await approverFor(cashier, body.approval)
      return priceCart(body?.lines, body?.discount, { ...opts, discountLimit: null })
    })
    // Changed prices: when the POS sends a manager's approval, it is checked here, so a wrong PIN is told before payment.
    if (priced.overrides.length && body?.approval && !hasPermission(cashier, 'pos.approve')) await approverFor(cashier, body.approval)
    return json(priced, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to check the cart', 400, NO_STORE) }
}
