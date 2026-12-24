import { requirePermission } from '@/lib/auth'
import AdminCustomerReceivable from '@/components/admin-customer-receivable'

export const dynamic = 'force-dynamic'

// One customer's statement (docs/erp-receivables-2026-12.md). Loads from /api/admin/receivables/[userId].
export default async function CustomerReceivablePage({ params }: { params: Promise<{ userId: string }> }) {
  await requirePermission('receivables.view')
  const { userId } = await params
  return <AdminCustomerReceivable userId={userId} />
}
