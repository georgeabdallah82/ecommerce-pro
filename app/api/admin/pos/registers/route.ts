import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'

// Admin > Till: the shop's registers (cash drawers). Adding, renaming and retiring them is the owner's (settings.manage).
// A register with history is retired, never deleted; one that is open cannot be retired.
const NO_STORE = { 'Cache-Control': 'no-store' }
const cleanName = (raw: unknown) => { const name = String(raw ?? '').trim().slice(0, 60); if (name.length < 2) throw userError('Give the register a name.'); return name }

export async function GET() {
  try {
    await requirePermission('settings.view')
    const registers = await db.posRegister.findMany({ orderBy: [{ status: 'asc' }, { name: 'asc' }], select: { id: true, name: true, status: true, shifts: { where: { status: { not: 'CLOSED' } }, select: { id: true, status: true, cashierId: true, openedAt: true }, take: 1 } } })
    return json({ registers }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load registers', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('settings.manage')
    const body = await req.json()
    const register = await db.posRegister.create({ data: { name: cleanName(body?.name) } }).catch((e: any) => { if (e?.code === 'P2002') throw userError('A register with that name already exists.', 409); throw e })
    await audit(actor.id, 'pos.register_created', 'PosRegister', register.id, { name: register.name })
    return json({ register }, { status: 201, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to add the register', 400, NO_STORE) }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requirePermission('settings.manage')
    const body = await req.json()
    const register = await db.posRegister.findUnique({ where: { id: String(body?.id ?? '') }, include: { shifts: { where: { status: { not: 'CLOSED' } }, take: 1 } } })
    if (!register) throw userError('Register not found.', 404)
    const data: { name?: string; status?: string } = {}
    if (body.name !== undefined) data.name = cleanName(body.name)
    if (body.status !== undefined) {
      if (!['ACTIVE', 'RETIRED'].includes(body.status)) throw userError('Unknown register status.')
      if (body.status === 'RETIRED' && register.shifts.length) throw userError('This register is open. Close it at the till first.', 409)
      data.status = body.status
    }
    const updated = await db.posRegister.update({ where: { id: register.id }, data }).catch((e: any) => { if (e?.code === 'P2002') throw userError('A register with that name already exists.', 409); throw e })
    await audit(actor.id, 'pos.register_updated', 'PosRegister', register.id, data)
    return json({ register: updated }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to update the register', 400, NO_STORE) }
}
