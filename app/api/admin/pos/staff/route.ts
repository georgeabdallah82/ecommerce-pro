import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { getDiscountLimit } from '@/lib/pos'
import { posStaff, setStaffPos, staffPos } from '@/lib/pos-staff'

// Admin › POS › Employees (docs/pos-staff-voids-2026-12.md): everyone who can sell at the POS, with their own discount
// limit and the registers they may open. GET with settings.view; POST (settings.manage) changes one person, and the
// change goes in the audit log with what it was before.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    await requirePermission('settings.view')
    const [data, shopLimit] = await Promise.all([posStaff(), getDiscountLimit()])
    return json({ ...data, shopLimit }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the employees', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('settings.manage')
    const body = await req.json().catch(() => ({}))
    const userId = String(body?.userId ?? '').slice(0, 64)
    const before = await staffPos(userId)
    const after = await setStaffPos(userId, { discountLimit: body?.discountLimit, registers: body?.registers })
    await audit(actor.id, 'pos.staff_settings', 'User', userId, { before, after })
    const [data, shopLimit] = await Promise.all([posStaff(), getDiscountLimit()])
    return json({ ...data, shopLimit }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to save the employee', 400, NO_STORE) }
}
