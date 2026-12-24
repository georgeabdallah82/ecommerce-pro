import { requirePermission } from '@/lib/auth'
import AdminBudgets from '@/components/admin-budgets'

export const dynamic = 'force-dynamic'

// Admin > Finance > Budgets (docs/erp-budgets-assets-2026-12.md). Loads from /api/admin/budgets.
export default async function BudgetsPage() {
  await requirePermission('accounting.view')
  return <AdminBudgets />
}
