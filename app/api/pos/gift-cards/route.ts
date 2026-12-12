import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { getStoreCurrency } from '@/lib/store-currency'
import { giftCardInfo } from '@/lib/pos-balances'

// A gift card's balance at the till, before it pays (lib/pos-balances.ts). The code is never sent back, only its last
// four characters. Limited per cashier, refused when unsure, so codes cannot be tried one after another.
export async function GET(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const limit = await consumeDurableRateLimit(`pos-gift-card-check:${cashier.id}`, 60, 60 * 60 * 1000, { failClosed: true })
    if (!limit.allowed) throw userError('Too many gift card checks in the last hour. Try again later.', 429)
    return json({ card: await giftCardInfo(new URL(req.url).searchParams.get('code'), await getStoreCurrency()) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return routeError(e, 'Unable to check the gift card', 400, { 'Cache-Control': 'no-store' }) }
}
