import { requireUser } from '@/lib/auth'
import { buyAgainItems } from '@/lib/order-again'
import { json } from '@/lib/utils'

// "Order again" on the homepage (components/home-order-again.tsx): the signed-in shopper's recent
// products at today's price and stock, the same list as "Buy again" on the account page. The
// homepage is cached and shared, so this is asked for from the browser.
export async function GET() {
  try {
    const user = await requireUser()
    const items = await buyAgainItems(user.id, 8)
    return json({ items }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === 'UNAUTHORIZED'
    return json({ items: [], ...(unauthorized ? {} : { error: 'Unable to load' }) }, { status: unauthorized ? 401 : 500, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
