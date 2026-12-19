import { requirePermission } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { cleanMenu, navigationForApp, saveMenuDraft } from '@/lib/navigation-admin'

const noStore = { 'Cache-Control': 'private, no-store' }

// Admin > Online store > Navigation for the Android app (lib/navigation-admin.ts). GET: the menu (draft or live), what
// a link can open, and what would look wrong (content.view). PUT {items}: saves the menu as the draft, like the web
// editor's Save (content.manage); POST /api/admin/theme/publish puts it live.
export async function GET() {
  try {
    await requirePermission('content.view')
    return json(await navigationForApp(), { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load the menu', 400, noStore) }
}

export async function PUT(req: Request) {
  try {
    const actor = await requirePermission('content.manage')
    const body = await req.json().catch(() => null) as { items?: unknown } | null
    const cleaned = cleanMenu(body?.items)
    if (!cleaned.ok) return json({ error: cleaned.error }, { status: 400, headers: noStore })
    await saveMenuDraft(cleaned.items)
    await audit(actor.id, 'theme.draft.updated', 'Theme', 'navigation.draft', { navigationUpdated: true, items: cleaned.items.length, from: 'app' })
    return json(await navigationForApp(), { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to save the menu', 400, noStore) }
}
