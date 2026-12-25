import { requireStaff } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { homeLayoutKey, parseHomeLayout } from '@/lib/admin-home-layout'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// The signed-in staff member's Home (docs/admin-custom-home-2026-12.md): which blocks it shows, in what order. Only
// known blocks are kept; a personal preference, so it isn't in the activity log.
export async function PUT(req: Request) {
  try {
    const user = await requireStaff()
    if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'Too large' }, { status: 413, headers: NO_STORE })
    const layout = parseHomeLayout(await req.json().catch(() => null))
    const key = homeLayoutKey(user.id), value = JSON.stringify(layout)
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
    return json({ layout }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not save your Home', 400, NO_STORE) }
}
