import { requirePermission } from '@/lib/auth'
import AdminQuotes from '@/components/admin-quotes'

export const dynamic = 'force-dynamic'

// Customer accounts > Quotes (docs/customer-quotes-2026-12.md).
export default async function QuotesPage() {
  await requirePermission('receivables.view')
  return <AdminQuotes />
}
