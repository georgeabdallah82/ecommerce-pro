import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { BUILT_IN_ROLES, PERMISSION_SECTIONS } from '@/lib/permission-groups'
import { ROLE_PERMISSIONS } from '@/lib/permissions'

const noStore = { 'Cache-Control': 'private, no-store' }

// What the Android app's Staff & roles screens show: the same permission sections, labels and built-in roles as the
// website's Users & roles page (lib/permission-groups.ts), so the app never keeps its own copy. Read only.
export async function GET() {
  try {
    await requirePermission('users.view')
    return json({
      sections: PERMISSION_SECTIONS,
      builtInRoles: BUILT_IN_ROLES.map(r => ({ ...r, permissions: ROLE_PERMISSIONS[r.key] })),
    }, { headers: noStore })
  } catch (e) { return routeError(e, 'Unable to load roles', 400, noStore) }
}
