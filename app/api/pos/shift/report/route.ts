import { db } from '@/lib/prisma'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { shiftReport } from '@/lib/pos-shift'

// A shift's report. A cashier sees their own shifts; staff with Reports or till approval see any.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const user = await requireStaff()
    const id = String(new URL(req.url).searchParams.get('id') || '')
    const shift = id ? await db.posShift.findUnique({ where: { id }, select: { cashierId: true } }) : null
    if (!shift) return json({ error: 'Shift not found' }, { status: 404, headers: NO_STORE })
    if (shift.cashierId !== user.id && !hasPermission(user, 'reports.view') && !hasPermission(user, 'pos.approve')) return json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE })
    return json({ report: await shiftReport(id) }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the report', 400, NO_STORE) }
}
