import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { getReturnApproval } from '@/lib/pos-returns'
import { activeShift } from '@/lib/pos-shift'
import { currentRate, getLbpStep } from '@/lib/pos-fx'
import { listApprovers } from '@/lib/pos-approval'
import { validTerminalId } from '@/lib/pos'
import { staffPos } from '@/lib/pos-staff'

// What the POS needs to start (docs/pos-registers-2026-12.md): the cashier's open register (if any, and whether it is
// on this POS), the registers that can be opened, the LBP rate, the pounds note step, and the managers who can approve.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const terminalId = validTerminalId(new URL(req.url).searchParams.get('terminal'))
    const [shift, registers, rate, lbpStep, approvers, returnApprovalCents, own] = await Promise.all([
      activeShift(cashier.id),
      db.posRegister.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, shifts: { where: { status: { not: 'CLOSED' } }, select: { cashierId: true }, take: 1 } } }),
      currentRate(), getLbpStep(), listApprovers(), getReturnApproval(), staffPos(cashier.id),
    ])
    // A shift a manager ended for this cashier in the last day (they left without ending it): say so when they come
    // back, so the cashier knows why their register is closed.
    const ended = shift ? null : await db.posShift.findFirst({ where: { cashierId: cashier.id, status: 'CLOSED', closedById: { not: cashier.id }, closedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } }, orderBy: { closedAt: 'desc' }, select: { closedAt: true, closedById: true, register: { select: { name: true } } } })
    const endedBy = ended?.closedById ? await db.user.findUnique({ where: { id: ended.closedById }, select: { name: true, email: true } }) : null
    return json({
      endedByManager: ended ? { register: ended.register.name, at: ended.closedAt, by: endedBy?.name?.trim() || endedBy?.email || 'A manager' } : null,
      shift: shift ? { id: shift.id, status: shift.status, register: shift.register, openedAt: shift.openedAt, here: !!terminalId && shift.terminalId === terminalId } : null,
      // Only the registers this person may open (Admin › POS › Employees); all of them when none are set.
      registers: registers.filter(r => !own.registers.length || own.registers.includes(r.id)).map(r => ({ id: r.id, name: r.name, busy: r.shifts.length > 0 })),
      rate: rate ? { lbpPerUsd: rate.lbpPerUsd, effectiveAt: rate.effectiveAt } : null,
      lbpStep, approvers, returnApprovalCents,
    }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the POS', 400, NO_STORE) }
}
