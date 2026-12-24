import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { createAsset, disposeAsset, listAssets, updateAsset, voidAsset } from '@/lib/fixed-assets-server'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Finance > Fixed assets (docs/erp-budgets-assets-2026-12.md). GET: the register with depreciation and book
// values (accounting.view). POST { action: 'create' | 'update' | 'dispose' | 'void' } (accounting.manage). Each posts
// to the books, so like a manual entry it needs the password (or a 2-step code) from the last few minutes.
export async function GET() {
  try {
    const user = await requirePermission('accounting.view')
    return json({ ...(await listAssets()), canManage: hasPermission(user, 'accounting.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load fixed assets', 500, NO_STORE) }
}

// The database's own refusals (migration erp_budgets_assets), said plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(Fixed assets are never deleted[^"\n]*|This asset was voided and cannot change|A sold or scrapped asset's money cannot change)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('accounting.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    if (!['create', 'update', 'dispose', 'void'].includes(String(body.action))) throw userError('Unknown action.', 400)
    await assertRecentSignIn(actor)
    switch (body.action) {
      case 'create': return json({ asset: await createAsset(actor, body) }, { status: 201, headers: NO_STORE })
      case 'update': return json({ asset: await updateAsset(actor, body.id, body) }, { headers: NO_STORE })
      case 'dispose': return json({ asset: await disposeAsset(actor, body.id, body) }, { headers: NO_STORE })
      default: return json({ asset: await voidAsset(actor, body.id, body.reason) }, { headers: NO_STORE })
    }
  } catch (e) { return routeError(guarded(e), 'Unable to save', 400, NO_STORE) }
}
