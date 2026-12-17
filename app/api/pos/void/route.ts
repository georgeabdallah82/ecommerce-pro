import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { validTerminalId } from '@/lib/pos'
import { recordVoid } from '@/lib/pos-voids'

// The POS reports items taken out of a sale before payment (docs/pos-staff-voids-2026-12.md): a line removed, a
// quantity lowered, the sale cleared, a held sale deleted. The server prices them; a manager reads them in
// Admin › POS › Void history. Sent again with the same reference, it is recorded once.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const limit = await consumeDurableRateLimit(`pos-void:${cashier.id}`, 600, 60 * 60 * 1000)
    if (!limit.allowed) throw userError('Too many changes in the last hour. Try again later.', 429)
    const body = await req.json().catch(() => ({}))
    const out = await recordVoid(cashier.id, { kind: body?.kind, terminalId: validTerminalId(body?.terminalId), items: body?.items, clientRef: body?.clientRef })
    return json({ ok: true, ...out }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to record the change', 400, NO_STORE) }
}
