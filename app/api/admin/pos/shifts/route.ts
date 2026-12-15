import { db } from '@/lib/prisma'
import { requirePermission, requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { audit } from '@/lib/audit'
import { managerCloseShift, shiftReport } from '@/lib/pos-shift'

// Admin > Till: recent shifts with their counted results (lib/pos-shift.ts). Reports or till approval needed.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    const user = await requireStaff()
    if (!hasPermission(user, 'reports.view') && !hasPermission(user, 'pos.approve')) return json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE })
    const shifts = await db.posShift.findMany({ orderBy: { openedAt: 'desc' }, take: 50, include: { register: { select: { name: true } } } })
    const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(shifts.map(s => s.cashierId))] } }, select: { id: true, name: true, email: true } })).map(u => [u.id, u.name?.trim() || u.email]))
    return json({ shifts: shifts.map(s => ({ id: s.id, register: s.register.name, cashier: people.get(s.cashierId) ?? 'Unknown', status: s.status, openedAt: s.openedAt, closedAt: s.closedAt, expectedUsd: s.expectedUsd, countedUsd: s.countedUsd, expectedLbp: s.expectedLbp, countedLbp: s.countedLbp, closeRate: s.closeRate })) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load shifts', 400, NO_STORE) }
}

// A manager ends a shift a cashier left open (lib/pos-shift.ts managerCloseShift): they count the drawer and say
// why. Needs the manager's POS permission (pos.approve).
export async function POST(req: Request) {
  try {
    const manager = await requirePermission('pos.approve')
    const body = await req.json().catch(() => ({}))
    const closed = await managerCloseShift(manager.id, String(body?.id || ''), { countedUsd: body?.countedUsd, countedLbp: body?.countedLbp, note: body?.note })
    await audit(manager.id, 'pos.shift_closed_by_manager', 'PosShift', closed.id, { cashierId: closed.cashierId, countedUsd: closed.countedUsd, countedLbp: closed.countedLbp, expectedUsd: closed.expectedUsd, expectedLbp: closed.expectedLbp, note: closed.closeNote })
    return json({ report: await shiftReport(closed.id) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to end the shift', 400, NO_STORE) }
}
