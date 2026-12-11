import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { MOVEMENT_TYPES, addMovement, type MovementType } from '@/lib/pos-shift'
import { approverFor } from '@/lib/pos-approval'
import { validTerminalId } from '@/lib/pos'

// Cash put into or taken out of the drawer (lib/pos-shift.ts). Money going out, and any adjustment, needs a manager's
// PIN unless the cashier may approve; cash in does not.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const terminalId = validTerminalId(body?.terminalId)
    if (!terminalId) throw userError('This till has no name. Reload the till and try again.')
    const type = String(body?.type) as MovementType
    if (!(type in MOVEMENT_TYPES)) throw userError('Choose what kind of cash movement this is.')
    const needsApproval = type !== 'CASH_IN'
    const approver = needsApproval ? await approverFor(cashier, body.approval) : null
    const movement = await addMovement(cashier.id, terminalId, body, approver?.id ?? null)
    await audit(cashier.id, 'pos.cash_movement', 'PosCashMovement', movement.id, { type, currency: movement.currency, amount: movement.amount, reason: movement.reason, approvedBy: approver?.id ?? null })
    return json({ movement }, { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'The cash movement could not be recorded. Please try again.', 400, NO_STORE) }
}
