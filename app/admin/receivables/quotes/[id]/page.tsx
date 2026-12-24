import { requirePermission } from '@/lib/auth'
import AdminQuoteDocument from '@/components/admin-quote-document'

export const dynamic = 'force-dynamic'

// One quote: print, send by link, turn into an invoice, cancel (docs/customer-quotes-2026-12.md).
export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('receivables.view')
  return <AdminQuoteDocument id={(await params).id} />
}
