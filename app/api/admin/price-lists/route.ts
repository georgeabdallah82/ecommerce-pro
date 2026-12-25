import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { assignCustomer, deletePriceList, loadPriceList, loadPriceLists, productsForCustomer, savePriceList, setListPrice } from '@/lib/price-lists'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Admin > Customers > Price lists (docs/price-lists-2026-12.md). GET: every list and the customer tags; ?id=: one list
// with its prices and customers; ?search=: products with their own prices, to add. POST { action: 'save' | 'delete' |
// 'price' | 'assign', ... } needs priceLists.manage.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('priceLists.view')
    const params = new URL(req.url).searchParams
    const canManage = hasPermission(user, 'priceLists.manage')
    if (params.get('search') !== null) return json(await productsForCustomer(null, params.get('search') || ''), { headers: NO_STORE })
    const id = params.get('id')
    if (id) {
      const list = await loadPriceList(id)
      if (!list) throw userError('Price list not found.', 404)
      return json({ list, canManage }, { headers: NO_STORE })
    }
    return json({ ...(await loadPriceLists()), canManage }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load price lists', 400, NO_STORE) }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('priceLists.manage')
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    switch (body.action) {
      case 'save': return json({ list: await savePriceList(actor, body) }, { status: body.id ? 200 : 201, headers: NO_STORE })
      case 'delete': await deletePriceList(actor, body.id); return json({ ok: true }, { headers: NO_STORE })
      case 'price': return json({ item: await setListPrice(actor, body) }, { headers: NO_STORE })
      case 'assign': return json({ assigned: await assignCustomer(actor, body) }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) { return routeError(e, 'Unable to save', 400, NO_STORE) }
}
