import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { createPosSale } from '@/lib/pos'

// Records a sale rung up at the till (lib/pos.ts). Safe to send again: the till's reference for the sale makes a
// retry return the order already recorded instead of a second one.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const { order, replay } = await createPosSale(cashier, body, { canDiscount: hasPermission(cashier, 'pos.discount') })
    if (!replay) await audit(cashier.id, 'pos.sale', 'Order', order.id, { orderNumber: order.orderNumber, total: order.grandTotal, discount: order.discountTotal, paymentMethod: order.paymentMethod })
    const tenders = order.tendersJson ? JSON.parse(order.tendersJson) : null
    return json({ order: { id: order.id, orderNumber: order.orderNumber, grandTotal: order.grandTotal, currency: order.currency, ...tenders }, replay }, { status: replay ? 200 : 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'The sale could not be recorded. Please try again.', 400, NO_STORE) }
}
