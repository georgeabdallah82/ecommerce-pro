import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { closeShift, getCloseTolerance, moveShift, openShift, setSuspended, shiftReport } from '@/lib/pos-shift'
import { approverFor } from '@/lib/pos-approval'
import { validTerminalId } from '@/lib/pos'

// Open, suspend, resume and close the cashier's register (lib/pos-shift.ts). Closing is counted blind: the cashier
// sends the counted drawer and only then gets what was expected. A difference above the tolerance (Admin > Till)
// needs a manager's PIN, unless the cashier may approve.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const terminalId = validTerminalId(body?.terminalId)
    if (!terminalId) throw userError('This POS has no name. Reload the POS and try again.')
    const action = String(body?.action || '')
    if (action === 'open') {
      const shift = await openShift(cashier.id, { registerId: body.registerId, terminalId, openingUsd: body.openingUsd, openingLbp: body.openingLbp })
      await audit(cashier.id, 'pos.shift_opened', 'PosShift', shift.id, { register: shift.register.name, openingUsd: shift.openingUsd, openingLbp: shift.openingLbp })
      return json({ shift: { id: shift.id, status: shift.status, register: { id: shift.register.id, name: shift.register.name }, openedAt: shift.openedAt, here: true } }, { status: 201, headers: NO_STORE })
    }
    if (action === 'suspend' || action === 'resume') {
      const shift = await setSuspended(cashier.id, terminalId, action === 'suspend')
      await audit(cashier.id, action === 'suspend' ? 'pos.shift_suspended' : 'pos.shift_resumed', 'PosShift', shift.id, {})
      return json({ ok: true, status: shift.status }, { headers: NO_STORE })
    }
    // Moving the open register to this POS needs a manager's PIN (or a cashier who may approve).
    if (action === 'move') {
      const approver = await approverFor(cashier, body.approval)
      const shift = await moveShift(cashier.id, terminalId, approver.id)
      return json({ shift: { id: shift.id, status: shift.status, register: shift.register, openedAt: shift.openedAt, here: true }, approvedBy: approver.name }, { headers: NO_STORE })
    }
    if (action === 'close') {
      const tolerance = await getCloseTolerance()
      let approvedBy: string | null = null
      const shift = await closeShift(cashier.id, terminalId, { countedUsd: body.countedUsd, countedLbp: body.countedLbp, note: body.note }, async diffCents => {
        if (Math.abs(diffCents) <= tolerance) return null
        const approver = await approverFor(cashier, body.approval)
        approvedBy = approver.id
        return approver.id
      })
      await audit(cashier.id, 'pos.shift_closed', 'PosShift', shift.id, { expectedUsd: shift.expectedUsd, countedUsd: shift.countedUsd, expectedLbp: shift.expectedLbp, countedLbp: shift.countedLbp, rate: shift.closeRate, approvedBy })
      return json({ report: await shiftReport(shift.id) }, { headers: NO_STORE })
    }
    throw userError('Unknown register action.')
  } catch (e) { return routeError(e, 'The register could not be updated. Please try again.', 400, NO_STORE) }
}
