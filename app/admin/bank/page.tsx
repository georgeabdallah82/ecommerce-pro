import { requirePermission } from '@/lib/auth'
import AdminBank from '@/components/admin-bank'

export const dynamic = 'force-dynamic'

// Admin > Finance > Bank reconciliation (docs/erp-bank-reconciliation-2026-12.md). Loads from /api/admin/bank.
export default async function BankPage() {
  await requirePermission('accounting.view')
  return <AdminBank />
}
