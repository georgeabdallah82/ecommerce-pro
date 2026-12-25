import { requirePermission } from '@/lib/auth'
import AdminCreditNoteDocument from '@/components/admin-credit-note-document'

export const dynamic = 'force-dynamic'

// One credit note, to print or save as PDF (docs/credit-notes-2026-12.md).
export default async function CreditNotePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('receivables.view')
  return <AdminCreditNoteDocument id={(await params).id} />
}
