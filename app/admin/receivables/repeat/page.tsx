import { requirePermission } from '@/lib/auth'
import AdminRepeatInvoices from '@/components/admin-repeat-invoices'

export const dynamic = 'force-dynamic'

// Customer accounts > Repeat invoices (docs/repeat-invoices-2026-12.md).
export default async function RepeatInvoicesPage() {
  await requirePermission('receivables.view')
  return <AdminRepeatInvoices />
}
