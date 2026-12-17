import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { getStoreCurrency } from '@/lib/store-currency'
import { getThemeState } from '@/lib/theme'
import { adminBrandCss } from '@/lib/admin-accent'
import { appearanceSettingKey, parseAppearance } from '@/lib/admin-appearance'
import { AdminAppearanceProvider } from '@/components/admin-appearance'
import PosTill from '@/components/pos-till'
import { getDiscountLimit } from '@/lib/pos'
import { discountLimitForUser } from '@/lib/pos-staff'
import ui from '@/components/admin-ui.module.css'
// The POS wears the admin's own look (docs/pos-retail-2026-12.md): the admin's tokens and Liquid Glass, the store's
// brand colour, and each staff member's Appearance (light or dark, glass level), saved per person as in the admin.
import '../admin/admin-overhaul.css'
import '../admin/admin-glass.css'

// The shop's POS (docs/till-2026-12.md), served on its own address (lib/pos-host.ts). Staff sign in with the usual
// staff sign-in (password and 2-step code); a cashier needs only the "POS (point of sale)" permission (Users & roles).
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'POS', robots: { index: false, follow: false } }

export default async function PosPage() {
  const user = await getCurrentUser()
  if (!user || user.role === 'CUSTOMER') redirect('/admin/login')
  const [currency, themeState, limit, appearanceRow] = await Promise.all([
    getStoreCurrency(), getThemeState().catch(() => null), getDiscountLimit(),
    db.setting.findUnique({ where: { key: appearanceSettingKey(user.id) } }).catch(() => null),
  ])
  const theme = themeState?.theme as any
  const personalLimit = await discountLimitForUser(user, limit)
  const brandCss = theme ? adminBrandCss(theme.colors) : ''
  const appearance = parseAppearance(appearanceRow?.value)
  const storeName = String(theme?.brandName || 'Shop').trim()
  const shell = (children: React.ReactNode) => (
    <>
      {brandCss ? <style dangerouslySetInnerHTML={{ __html: brandCss }}/> : null}
      <div className="adminShell posShell"><AdminAppearanceProvider initial={appearance}>{children}</AdminAppearanceProvider></div>
    </>
  )
  if (!hasPermission(user, 'pos.sell')) {
    return shell(
      <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className={ui.card} style={{ maxWidth: 440, padding: 24, textAlign: 'center', display: 'grid', gap: 12 }}>
          <h1 style={{ fontSize: 22, margin: 0 }}>No access to the POS</h1>
          <p className={ui.muted} style={{ margin: 0 }}>Your account cannot sell at the POS. Ask the owner to give your role the “POS (point of sale)” permission in Users &amp; roles.</p>
          <form action="/api/auth/logout" method="post"><button type="submit" className={`${ui.btn} ${ui.btnSecondary}`}>Sign out</button></form>
        </div>
      </main>
    )
  }
  return shell(<PosTill cashierId={user.id} cashierName={user.name?.trim() || user.email} storeName={storeName} logoUrl={theme?.logoUrl || null} logoDarkUrl={theme?.logoUrlDark || null} currency={currency} canDiscount={hasPermission(user, 'pos.discount')} discountLimit={personalLimit} canApprove={hasPermission(user, 'pos.approve')}/>)
}
