import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getStoreCurrency } from '@/lib/store-currency'
import { getThemeState } from '@/lib/theme'
import PosTill from '@/components/pos-till'
import { discountLimitFor, getDiscountLimit } from '@/lib/pos'

// The shop's till (docs/till-2026-12.md), served on its own address (lib/pos-host.ts). Staff sign in with the usual
// staff sign-in (password and 2-step code); a cashier needs only the "POS (point of sale)" permission (Users & roles).
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'POS', robots: { index: false, follow: false } }

export default async function PosPage() {
  const user = await getCurrentUser()
  if (!user || user.role === 'CUSTOMER') redirect('/admin/login')
  if (!hasPermission(user, 'pos.sell')) {
    return (
      <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, fontFamily: 'system-ui, sans-serif', background: '#f4f5f7', color: '#14161a' }}>
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>No access to the POS</h1>
          <p style={{ color: '#4a5160', margin: '0 0 20px' }}>Your account cannot sell at the POS. Ask the owner to give your role the “POS (point of sale)” permission in Users &amp; roles.</p>
          <form action="/api/auth/logout" method="post"><button type="submit" style={{ minHeight: 44, padding: '0 20px', borderRadius: 10, border: '1px solid #c9ced8', background: '#fff', fontSize: 15, cursor: 'pointer' }}>Sign out</button></form>
        </div>
      </main>
    )
  }
  const [currency, themeState, limit] = await Promise.all([getStoreCurrency(), getThemeState().catch(() => null), getDiscountLimit()])
  const storeName = String((themeState?.theme as any)?.brandName || 'Shop').trim()
  return <PosTill cashierId={user.id} cashierName={user.name?.trim() || user.email} storeName={storeName} currency={currency} canDiscount={hasPermission(user, 'pos.discount')} discountLimit={discountLimitFor(user, limit)} canApprove={hasPermission(user, 'pos.approve')} />
}
