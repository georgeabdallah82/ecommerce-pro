import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { runInBackground } from '@/lib/background'
import { checkLowStockAlerts } from '@/lib/push'
import { cancelTake, countItem, deleteBatch, findItems, listTakes, loadBatches, locations, postTake, recordBatch, removeLine, startTake, takeDetail, writeOffBatch } from '@/lib/stock-control-server'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// Inventory > Stock takes, and Inventory > Batches & expiry (docs/erp-stock-control-2026-12.md).
// GET ?view=takes | take&id= | batches | find&q=[&location=]: inventory.view.
// POST { action }: start, count, remove-line, post (with the password again), cancel, batch, delete-batch,
// write-off: inventory.manage.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('inventory.view')
    const p = new URL(req.url).searchParams
    const canManage = hasPermission(user, 'inventory.manage')
    switch (p.get('view')) {
      case 'take': return json({ take: await takeDetail(p.get('id')), canManage }, { headers: NO_STORE })
      case 'batches': return json({ ...(await loadBatches()), canManage }, { headers: NO_STORE })
      case 'find': return json({ items: await findItems(p.get('q'), p.has('location') ? p.get('location') : undefined) }, { headers: NO_STORE })
      default: return json({ takes: await listTakes(), locations: await locations(), canManage }, { headers: NO_STORE })
    }
  } catch (e) {
    return routeError(e, 'Unable to load', 400, NO_STORE)
  }
}

// The database's own refusals (migration erp_stock_control), said plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(This stock take is [a-z]+ and cannot change|Stock takes are never deleted[^"\n]*|This batch is closed and cannot change|A batch's product and quantity cannot change[^"\n]*)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('inventory.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'start': return json({ take: await startTake(actor, body) }, { status: 201, headers: NO_STORE })
      case 'count': return json({ line: await countItem(actor, body) }, { headers: NO_STORE })
      case 'remove-line': return json(await removeLine(actor, body), { headers: NO_STORE })
      case 'post': {
        // Posting changes many quantities and the books at once: the password (or a 2-step code) again.
        await assertRecentSignIn(actor)
        const r = await postTake(actor, body.id)
        if (r.changed.length) runInBackground(checkLowStockAlerts(r.changed).catch(error => console.error('[push] low stock alert failed', error)))
        return json({ take: r.take, totals: r.totals }, { headers: NO_STORE })
      }
      case 'cancel': return json({ take: await cancelTake(actor, body.id) }, { headers: NO_STORE })
      case 'batch': return json({ batch: await recordBatch(actor, body) }, { status: 201, headers: NO_STORE })
      case 'delete-batch': return json(await deleteBatch(actor, body.id), { headers: NO_STORE })
      case 'write-off': {
        const r = await writeOffBatch(actor, body)
        return json(r, { headers: NO_STORE })
      }
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(guarded(e), 'Unable to save', 400, NO_STORE)
  }
}
