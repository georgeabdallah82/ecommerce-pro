import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { UserError } from '@/lib/user-error'
import { createPosSale, getDiscountLimit, saleStatus } from '@/lib/pos'
import { discountLimitForUser } from '@/lib/pos-staff'
import { recordOfflineSale } from '@/lib/pos-offline'

// Records a sale rung up at the POS (lib/pos.ts). Safe to send again: the POS's reference for the sale, bound to its
// cashier and till, makes a retry return the order already recorded instead of a second one.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  let cashierId: string | null = null, clientRef: unknown = null
  try {
    const cashier = await requirePermission('pos.sell')
    cashierId = cashier.id
    const body = await req.json()
    clientRef = body?.clientRef
    // A sale the till kept while the internet was down (lib/pos-offline.ts): recorded as it happened, checked, never
    // refused for what changed since. Its own audit entry (pos.offline_sale) lists anything to check.
    if (body?.offline) {
      const { order, replay, flags } = await recordOfflineSale(cashier, body, { discountLimit: await discountLimitForUser(cashier, await getDiscountLimit()) })
      const tenders = order.tendersJson ? JSON.parse(order.tendersJson) : null
      return json({ order: { id: order.id, orderNumber: order.orderNumber, grandTotal: order.grandTotal, currency: order.currency, ...tenders, giftCards: [] }, replay, flags }, { status: replay ? 200 : 201, headers: NO_STORE })
    }
    const { order, replay, ...made } = await createPosSale(cashier, body, { canDiscount: hasPermission(cashier, 'pos.discount'), discountLimit: await discountLimitForUser(cashier, await getDiscountLimit()), canApprove: hasPermission(cashier, 'pos.approve') })
    if (!replay) await audit(cashier.id, 'pos.sale', 'Order', order.id, { orderNumber: order.orderNumber, total: order.grandTotal, discount: order.discountTotal, paymentMethod: order.paymentMethod, terminalId: order.terminalId })
    const tenders = order.tendersJson ? JSON.parse(order.tendersJson) : null
    // Gift cards sold on this sale: their codes, for the customer (also on the receipt). A retry finds the same cards.
    const giftCards = 'giftCards' in made ? made.giftCards : (await db.giftCard.findMany({ where: { id: { in: (await db.orderItem.findMany({ where: { orderId: order.id }, select: { id: true } })).map(i => `giftcard-order-${i.id}`) } }, select: { code: true, last4: true, balance: true } }))
    return json({ order: { id: order.id, orderNumber: order.orderNumber, grandTotal: order.grandTotal, currency: order.currency, ...tenders, giftCards }, replay }, { status: replay ? 200 : 201, headers: NO_STORE })
  } catch (e) {
    // A sale that failed for a reason other than the cashier's input (database, connection) is written to the staff
    // activity log, so it can be traced. None of it was kept (one transaction); the POS keeps the cart to try again.
    if (cashierId && !(e instanceof UserError) && !(e instanceof Error && ['UNAUTHORIZED', 'FORBIDDEN'].includes(e.message))) {
      await audit(cashierId, 'pos.sale_failed', 'Order', undefined, { clientRef: String(clientRef ?? '').slice(0, 64), error: e instanceof Error ? e.name : 'unknown' }).catch(() => undefined)
    }
    return routeError(e, 'The sale could not be recorded. Please try again.', 400, NO_STORE)
  }
}

// GET ?ref=&terminal=: did this sale go through? Only the cashier and till that made the reference get an answer.
export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const params = new URL(req.url).searchParams
    return json(await saleStatus(cashier.id, params.get('ref'), params.get('terminal')), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to check the sale', 400, NO_STORE) }
}
