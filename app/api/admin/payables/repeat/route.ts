import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createRepeatBill, listRepeatBills, setRepeatBillStatus } from '@/lib/repeat-bills'
import { getStoreCurrency } from '@/lib/store-currency'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Payables > Repeat bills (docs/repeat-bills-2026-12.md). GET lists them; POST { action: 'create', ... } sets one up,
// { action: 'status', id, to: 'active' | 'paused' | 'ended' } pauses, resumes or ends one.
export async function GET() {
  try {
    const user = await requirePermission('payables.view')
    return json({ repeats: await listRepeatBills(), currency: await getStoreCurrency(), canManage: hasPermission(user, 'payables.manage') }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load repeat bills', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('payables.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (body?.action === 'create') return json({ repeat: await createRepeatBill(actor, body) }, { status: 201, headers: NO_STORE })
    if (body?.action === 'status') return json({ repeat: await setRepeatBillStatus(actor, body.id, body.to) }, { headers: NO_STORE })
    return json({ error: 'Unknown action' }, { status: 400, headers: NO_STORE })
  } catch (e) { return routeError(e, 'Could not save', 400, NO_STORE) }
}
