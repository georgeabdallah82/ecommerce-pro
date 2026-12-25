import { requireStaff } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { navPinsKey, parsePins } from '@/lib/admin-areas'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// The signed-in staff member's pinned admin pages (docs/admin-redesign-2026-12.md): the same on every device. Only
// known admin pages are kept; a personal preference, so it isn't in the activity log.
export async function PUT(req: Request) {
  try {
    const user = await requireStaff()
    if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'Too large' }, { status: 413, headers: NO_STORE })
    const body = await req.json().catch(() => null) as { pinned?: unknown } | null
    const pinned = parsePins(body?.pinned)
    const key = navPinsKey(user.id), value = JSON.stringify(pinned)
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
    return json({ pinned }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not save your pinned pages', 400, NO_STORE) }
}
