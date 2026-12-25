import { requirePermission } from '@/lib/auth'
import AdminPayroll from '@/components/admin-payroll'

export const dynamic = 'force-dynamic'

// Admin > Finance > Payroll (docs/payroll-2026-12.md). Loads from /api/admin/payroll.
export default async function PayrollPage() {
  await requirePermission('payroll.view')
  return <AdminPayroll />
}
