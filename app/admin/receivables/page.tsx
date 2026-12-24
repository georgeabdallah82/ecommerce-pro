import { requirePermission } from '@/lib/auth'
import AdminReceivables from '@/components/admin-receivables'

export const dynamic = 'force-dynamic'

// Admin > Finance > Customer accounts (docs/erp-receivables-2026-12.md). Loads from /api/admin/receivables.
export default async function ReceivablesPage() {
  await requirePermission('receivables.view')
  return <AdminReceivables />
}
