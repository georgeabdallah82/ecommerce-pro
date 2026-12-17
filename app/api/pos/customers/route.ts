import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { getStoreCurrency } from '@/lib/store-currency'
import { customerById, findCustomers } from '@/lib/pos-balances'
import { accountSummary } from '@/lib/pos-accounts'
import { coinBalance } from '@/lib/pos-loyalty'
import { db } from '@/lib/prisma'

// The POS finds a customer by their whole phone number or email (lib/pos-balances.ts): never a list to browse. What
// comes back is a short name, masked contact, their store credit and, when the shop lets them pay later, their account
// (limit, what they owe, what is left: docs/pos-on-account-2026-12.md). Limited per cashier, refused when unsure.
const withAccount = (list: { id: string }[]) => Promise.all(list.map(async c => ({ ...c, account: await accountSummary(db, c.id), coins: await coinBalance(db, c.id) })))
export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const limit = await consumeDurableRateLimit(`pos-customer-lookup:${cashier.id}`, 120, 60 * 60 * 1000, { failClosed: true })
    if (!limit.allowed) throw userError('Too many customer searches in the last hour. Try again later.', 429)
    const params = new URL(req.url).searchParams, currency = await getStoreCurrency()
    // ?id=: the customer already on the sale, read again (their store credit after a payment was refused).
    if (params.get('id')) return json({ customers: await withAccount(await customerById(params.get('id'), currency)) }, { headers: { 'Cache-Control': 'no-store' } })
    return json({ customers: await withAccount(await findCustomers(params.get('q'), currency)) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return routeError(e, 'Unable to find the customer', 400, { 'Cache-Control': 'no-store' }) }
}
