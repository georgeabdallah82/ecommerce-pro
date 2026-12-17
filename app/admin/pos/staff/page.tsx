import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { getDiscountLimit } from '@/lib/pos'
import { posStaff } from '@/lib/pos-staff'
import Link from '@/components/admin-link'
import AdminPosStaff from '@/components/admin-pos-staff'
import ui from '@/components/admin-ui.module.css'
import s from '@/components/admin-pos-day.module.css'

export const metadata = { title: 'POS employees' }
export const dynamic = 'force-dynamic'

// Admin › POS › Employees (docs/pos-staff-voids-2026-12.md): who can sell at the POS, what each may do, their own
// discount limit and the registers they may open. settings.view to see, settings.manage to change.
export default async function Page() {
  const user = await requirePermission('settings.view')
  const [data, shopLimit] = await Promise.all([posStaff(), getDiscountLimit()])
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <p className={ui.muted} style={{ margin: 0 }}><Link className={ui.textLink} href="/admin/pos">POS</Link> › Employees</p>
          <h1 className={ui.title}>POS employees</h1>
          <p className={ui.muted} style={{ margin: 0 }}>Everyone who can sell at the POS. Give someone their own discount limit, or keep them to some registers. Roles and permissions are set in <Link className={ui.textLink} href="/admin/users">Users &amp; roles</Link>.</p>
        </div>
      </div>
      <AdminPosStaff initial={{ ...data, shopLimit }} canManage={hasPermission(user, 'settings.manage')}/>
    </div>
  )
}
