import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { getReturnApproval } from '@/lib/pos-returns'
import { activeShift } from '@/lib/pos-shift'
import { currentRate, getLbpStep } from '@/lib/pos-fx'
import { listApprovers } from '@/lib/pos-approval'
import { validTerminalId } from '@/lib/pos'

// What the till needs to start (docs/pos-registers-2026-12.md): the cashier's open register (if any, and whether it is
// on this till), the registers that can be opened, the LBP rate, the pounds note step, and the managers who can approve.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const terminalId = validTerminalId(new URL(req.url).searchParams.get('terminal'))
    const [shift, registers, rate, lbpStep, approvers, returnApprovalCents] = await Promise.all([
      activeShift(cashier.id),
      db.posRegister.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, shifts: { where: { status: { not: 'CLOSED' } }, select: { cashierId: true }, take: 1 } } }),
      currentRate(), getLbpStep(), listApprovers(), getReturnApproval(),
    ])
    return json({
      shift: shift ? { id: shift.id, status: shift.status, register: shift.register, openedAt: shift.openedAt, here: !!terminalId && shift.terminalId === terminalId } : null,
      registers: registers.map(r => ({ id: r.id, name: r.name, busy: r.shifts.length > 0 })),
      rate: rate ? { lbpPerUsd: rate.lbpPerUsd, effectiveAt: rate.effectiveAt } : null,
      lbpStep, approvers, returnApprovalCents,
    }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the till', 400, NO_STORE) }
}
