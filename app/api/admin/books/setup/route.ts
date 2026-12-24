import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { loadSetup, saveOpening } from '@/lib/books-setup'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Books > Set up the books (docs/books-setup-2026-12.md). GET: the opening balances saved, suggestions
// and what is still to do (accounting.view). POST: save the opening balances, which posts to the books: like a manual
// entry, accounting.manage and the password (or a 2-step code) from the last few minutes.
export async function GET() {
  try {
    const user = await requirePermission('accounting.view')
    return json({ ...(await loadSetup()), canManage: hasPermission(user, 'accounting.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load', 500, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('accounting.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    await assertRecentSignIn(actor)
    return json(await saveOpening(actor, body), { headers: NO_STORE })
  } catch (e) {
    const message = e instanceof Error ? e.message : ''
    const closed = /The books for (\d{4}-\d{2}) are closed/.exec(message)
    return routeError(closed ? userError(closed[0], 409) : e, 'Unable to save', 400, NO_STORE)
  }
}
