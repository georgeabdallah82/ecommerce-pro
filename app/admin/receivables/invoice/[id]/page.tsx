import { requirePermission } from '@/lib/auth'
import AdminInvoiceDocument from '@/components/admin-invoice-document'

export const dynamic = 'force-dynamic'

// One customer invoice, to print, save as PDF, email or send on WhatsApp (docs/customer-invoices-print-2026-12.md).
export default async function InvoiceDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('receivables.view')
  return <AdminInvoiceDocument id={(await params).id} />
}
