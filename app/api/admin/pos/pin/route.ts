import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { setOwnPin } from '@/lib/pos-approval'

// Admin > Till: a manager sets their own approval PIN, confirmed with their account password (lib/pos-approval.ts).
// Nobody can set or read another person's PIN.
export async function POST(req: Request) {
  try {
    const actor = await requirePermission('pos.approve')
    const body = await req.json()
    await setOwnPin(actor, body?.pin, body?.password)
    await audit(actor.id, 'pos.pin_set', 'User', actor.id, {})
    return json({ ok: true })
  } catch (e) { return routeError(e, 'Unable to save the PIN', 400) }
}
