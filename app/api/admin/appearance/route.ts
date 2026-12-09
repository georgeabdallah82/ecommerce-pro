import { requireStaff } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { appearanceSettingKey, normalizeAppearance, parseAppearance } from '@/lib/admin-appearance'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

function failure(error: unknown) {
  if (error instanceof Error && error.message === 'FORBIDDEN') return json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE })
  if (error instanceof Error && error.message === 'UNAUTHORIZED') return json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  console.error('[admin/appearance] failure', error)
  return json({ error: 'Unable to save your appearance' }, { status: 500, headers: NO_STORE })
}

// The signed-in staff member's own appearance (Admin › Appearance). Personal, like My profile: any staff member,
// only their own row, nothing about the store changes.
export async function GET() {
  try {
    const user = await requireStaff()
    const row = await db.setting.findUnique({ where: { key: appearanceSettingKey(user.id) } })
    return json({ appearance: parseAppearance(row?.value) }, { headers: NO_STORE })
  } catch (error) { return failure(error) }
}

export async function PUT(req: Request) {
  try {
    const user = await requireStaff()
    if (Number(req.headers.get('content-length') || 0) > 2048) return json({ error: 'Too large' }, { status: 413, headers: NO_STORE })
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return json({ error: 'Send the appearance as JSON.' }, { status: 400, headers: NO_STORE })
    const appearance = normalizeAppearance(body)
    const key = appearanceSettingKey(user.id)
    const value = JSON.stringify(appearance)
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
    return json({ appearance }, { headers: NO_STORE })
  } catch (error) { return failure(error) }
}
