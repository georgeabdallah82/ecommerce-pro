import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { accountsList } from '@/lib/pos-accounts'

// Admin › POS › On-account customers (docs/pos-on-account-2026-12.md): everyone with an account or a balance, what
// they owe and how old it is. customers.view or reports.view.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    const user = await requireStaff()
    if (!hasPermission(user, 'customers.view') && !hasPermission(user, 'reports.view')) return json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE })
    return json(await accountsList(), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the accounts', 400, NO_STORE) }
}
