import { requirePermission } from '@/lib/auth'
import { AdminPayrollRun } from '@/components/admin-payroll'

export const dynamic = 'force-dynamic'

// One month's payroll (docs/payroll-2026-12.md).
export default async function PayrollRunPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('payroll.view')
  const { id } = await params
  return <AdminPayrollRun id={id} />
}
