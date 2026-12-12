import { db } from '@/lib/prisma'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

// Admin > Till: recent shifts with their counted results (lib/pos-shift.ts). Reports or till approval needed.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    const user = await requireStaff()
    if (!hasPermission(user, 'reports.view') && !hasPermission(user, 'pos.approve')) return json({ error: 'FORBIDDEN' }, { status: 403 })
    const shifts = await db.posShift.findMany({ orderBy: { openedAt: 'desc' }, take: 50, include: { register: { select: { name: true } } } })
    const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(shifts.map(s => s.cashierId))] } }, select: { id: true, name: true, email: true } })).map(u => [u.id, u.name?.trim() || u.email]))
    return json({ shifts: shifts.map(s => ({ id: s.id, register: s.register.name, cashier: people.get(s.cashierId) ?? 'Unknown', status: s.status, openedAt: s.openedAt, closedAt: s.closedAt, expectedUsd: s.expectedUsd, countedUsd: s.countedUsd, expectedLbp: s.expectedLbp, countedLbp: s.countedLbp, closeRate: s.closeRate })) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load shifts', 400, NO_STORE) }
}
