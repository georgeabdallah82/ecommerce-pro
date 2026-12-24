import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { createRepeatInvoice, listRepeatInvoices, setRepeatStatus } from '@/lib/repeat-invoices'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Repeat invoices (docs/repeat-invoices-2026-12.md). GET ?userId=: everyone's, or one customer's (receivables.view).
// POST (receivables.manage): { action: 'create' } sets one up; 'pause', 'resume', 'end' change it.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('receivables.view')
    const userId = new URL(req.url).searchParams.get('userId')?.slice(0, 64) || undefined
    return json({ repeats: await listRepeatInvoices(userId), currency: await getStoreCurrency(), canManage: hasPermission(user, 'receivables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load repeat invoices', 500, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('receivables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'create': return json({ repeat: await createRepeatInvoice(actor, body) }, { status: 201, headers: NO_STORE })
      case 'pause': return json({ repeat: await setRepeatStatus(actor, body.id, 'paused') }, { headers: NO_STORE })
      case 'resume': return json({ repeat: await setRepeatStatus(actor, body.id, 'active') }, { headers: NO_STORE })
      case 'end': return json({ repeat: await setRepeatStatus(actor, body.id, 'ended') }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) { return routeError(e, 'Unable to save', 400, NO_STORE) }
}
