import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { getStoreCurrency } from '@/lib/store-currency'
import { customerById, findCustomers } from '@/lib/pos-balances'

// The till finds a customer by their whole phone number or email (lib/pos-balances.ts): never a list to browse. What
// comes back is a short name, masked contact and their store credit. Limited per cashier, refused when unsure.
export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const limit = await consumeDurableRateLimit(`pos-customer-lookup:${cashier.id}`, 120, 60 * 60 * 1000, { failClosed: true })
    if (!limit.allowed) throw userError('Too many customer searches in the last hour. Try again later.', 429)
    const params = new URL(req.url).searchParams, currency = await getStoreCurrency()
    // ?id=: the customer already on the sale, read again (their store credit after a payment was refused).
    if (params.get('id')) return json({ customers: await customerById(params.get('id'), currency) }, { headers: { 'Cache-Control': 'no-store' } })
    return json({ customers: await findCustomers(params.get('q'), currency) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return routeError(e, 'Unable to find the customer', 400, { 'Cache-Control': 'no-store' }) }
}
