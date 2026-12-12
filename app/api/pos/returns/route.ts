import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { validTerminalId } from '@/lib/pos'
import { createPosReturn, findSaleForReturn, findSalesByPhone, prepareReturn } from '@/lib/pos-returns'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { runInBackground } from '@/lib/background'

// Returns at the till (lib/pos-returns.ts). GET ?number=: a till sale with what can still come back. GET ?phone=: the
// customer's recent till sales (the whole number typed; phones come back masked). POST: records a return and its
// refund from this cashier's open register; safe to send again with the same reference.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    await requirePermission('pos.sell')
    const params = new URL(req.url).searchParams
    if (params.get('phone')) return json({ sales: await findSalesByPhone(params.get('phone')) }, { headers: NO_STORE })
    const sale = await findSaleForReturn(params.get('number'))
    if (!sale) return json({ error: 'No till sale has that receipt number.' }, { status: 404, headers: NO_STORE })
    return json({ sale }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to find the sale', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    // { check: true }: is this return right, and is the manager's approval (when needed) good? Used before an exchange
    // goes into the cart; nothing is written.
    if (body?.check === true) {
      const prepared = await prepareReturn(cashier, body, body.approval)
      return json({ value: prepared.value, approvedBy: prepared.approvedBy ? { name: prepared.approvedBy.name, self: prepared.approvedBy.self } : null }, { headers: NO_STORE })
    }
    const terminalId = validTerminalId(body?.terminalId)
    if (!terminalId) throw userError('This till has no name. Reload the till and try again.')
    const result = await createPosReturn(cashier, body, terminalId)
    if (!result.replay) {
      const o = await db.order.findUnique({ where: { id: result.returnRequest.orderId }, select: { id: true, orderNumber: true, status: true, paymentStatus: true } })
      if (o) runInBackground(dispatchWebhookEvent('order.updated', o).catch(e => console.error('[webhook] order.updated dispatch failed', e)))
    }
    return json({ return: { id: result.returnRequest.id, value: result.returnRequest.refundAmount }, refund: result.refund, replay: result.replay }, { status: result.replay ? 200 : 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'The return could not be recorded. Nothing was refunded in the system; try again.', 400, NO_STORE) }
}
