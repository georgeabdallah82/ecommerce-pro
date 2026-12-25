import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { isUnread, loadNotices, markSeen, noticesSeenKey, parseSeen } from '@/lib/admin-notifications'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// The notifications center (docs/admin-notifications-2026-12.md). GET: this person's notices, each marked new or not.
// POST { keys?: string[] }: mark those notices read (no keys: every notice shown now). Read state is a personal
// preference, so it isn't in the activity log.
async function view(userId: string, can: (p: Parameters<typeof hasPermission>[1]) => boolean, seen?: Record<string, string>) {
  const notices = await loadNotices(can, userId)
  const read = seen ?? parseSeen((await db.setting.findUnique({ where: { key: noticesSeenKey(userId) } }))?.value)
  const items = notices.map(n => ({ ...n, unread: isUnread(n, read) }))
  return { items, unread: items.filter(i => i.unread).length }
}

export async function GET() {
  try {
    const user = await requireStaff()
    return json(await view(user.id, p => hasPermission(user, p)), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not load notifications', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const user = await requireStaff()
    if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'Too large' }, { status: 413, headers: NO_STORE })
    const body = await req.json().catch(() => ({})) as { keys?: unknown }
    const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(user, p)
    const key = noticesSeenKey(user.id)
    const seen = parseSeen((await db.setting.findUnique({ where: { key } }))?.value)
    const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === 'string').slice(0, 50) : (await loadNotices(can, user.id)).map(n => n.key)
    const next = markSeen(seen, keys)
    const value = JSON.stringify(next)
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
    return json(await view(user.id, can, next), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not update notifications', 400, NO_STORE) }
}
