import { requireStaff } from '@/lib/auth'
import AdminApprovals from '@/components/admin-approvals'

export const dynamic = 'force-dynamic'

// Admin > Finance > Approvals (docs/erp-approvals-staff-time-2026-12.md). Every staff member sees their own requests;
// people who may decide see everyone's.
export default async function ApprovalsPage() {
  await requireStaff()
  return <AdminApprovals />
}
