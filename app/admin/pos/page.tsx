import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getDiscountLimit } from '@/lib/pos'
import { configuredPosHost } from '@/lib/pos-host'
import TillSettings from '@/components/admin-till-settings'
import ui from '@/components/admin-ui.module.css'

export const metadata = { title: 'Till' }
export const dynamic = 'force-dynamic'

// The shop's till (docs/till-2026-12.md): its address, and its settings. Seeing it needs settings.view; changing it
// is the owner's (settings.manage), like every store setting.
export default async function TillAdminPage() {
  const user = await requirePermission('settings.view')
  const host = configuredPosHost() || 'pos.<your domain>'
  return (
    <div>
      <div className={ui.sectionHead}>
        <div><h1 className={ui.title}>Till</h1><p className={ui.muted}>The shop&apos;s till runs at <strong>https://{host}</strong>. Staff sign in there with their usual staff account; a cashier needs a role with “Shop till” (Users &amp; roles).</p></div>
      </div>
      <TillSettings discountLimit={await getDiscountLimit()} canEdit={hasPermission(user, 'settings.manage')} />
    </div>
  )
}
