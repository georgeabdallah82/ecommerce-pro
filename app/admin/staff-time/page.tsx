import { requireStaff } from '@/lib/auth'
import AdminStaffTime from '@/components/admin-staff-time'

export const dynamic = 'force-dynamic'

// Home > Staff time (docs/erp-approvals-staff-time-2026-12.md).
export default async function StaffTimePage() {
  await requireStaff()
  return <AdminStaffTime />
}
