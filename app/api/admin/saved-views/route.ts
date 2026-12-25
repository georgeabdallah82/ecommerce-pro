import { requireStaff } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { parseSavedViews, savedViewsKey } from '@/lib/admin-saved-views'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// The signed-in staff member's saved views (docs/admin-saved-views-2026-12.md): the same on every device. Only known
// list pages and their known filters are kept; a personal preference, so it isn't in the activity log.
export async function PUT(req: Request) {
  try {
    const user = await requireStaff()
    if (Number(req.headers.get('content-length') || 0) > 16384) return json({ error: 'Too large' }, { status: 413, headers: NO_STORE })
    const body = await req.json().catch(() => null) as { views?: unknown } | null
    const views = parseSavedViews(body?.views)
    const key = savedViewsKey(user.id), value = JSON.stringify(views)
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
    return json({ views }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not save your views', 400, NO_STORE) }
}
