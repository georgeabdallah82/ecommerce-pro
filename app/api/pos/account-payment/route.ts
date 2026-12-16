import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { db } from '@/lib/prisma'
import { validTerminalId } from '@/lib/pos'
import { accountSummary, receivePayment } from '@/lib/pos-accounts'
import { userError } from '@/lib/user-error'

// A customer pays toward their account at the POS (docs/pos-on-account-2026-12.md). Cash goes into the cashier's open
// register and counts in its drawer. Never more than the customer owes; the same reference twice is one payment.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json().catch(() => ({}))
    const terminalId = validTerminalId(body?.terminalId)
    if (!terminalId) throw userError('This POS has no name. Reload the POS and try again.')
    const { entry, replay } = await receivePayment({ userId: body?.customerId, amount: body?.amount, lbp: body?.lbp, method: body?.method, clientRef: body?.clientRef }, { actorId: cashier.id, terminalId, rate: body?.rate })
    if (!replay) await audit(cashier.id, 'pos.account_payment', 'CustomerAccountEntry', entry.id, { userId: entry.userId, method: entry.method, amount: -entry.amount, lbp: entry.lbp, shiftId: entry.shiftId })
    return json({ payment: { amount: -entry.amount, method: entry.method, lbp: entry.lbp, at: entry.createdAt }, account: await accountSummary(db, entry.userId), replay }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to take the payment', 400, NO_STORE) }
}
