import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { loadBudget, saveBudget } from '@/lib/budgets-server'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Budgets (docs/erp-budgets-assets-2026-12.md). GET ?year: each income and expense account's monthly
// budget, what the books show, and last year (accounting.view). POST { year, rows }: save (accounting.manage).
export async function GET(req: Request) {
  try {
    const user = await requirePermission('accounting.view')
    return json({ ...(await loadBudget(new URL(req.url).searchParams.get('year'))), canManage: hasPermission(user, 'accounting.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load the budget', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('accounting.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    return json(await saveBudget(actor, body), { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to save the budget', 400, NO_STORE) }
}
