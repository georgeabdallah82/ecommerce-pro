import { requirePermission } from '@/lib/auth'
import AdminBooks from '@/components/admin-books'

export const dynamic = 'force-dynamic'

// Admin > Finance > Books (docs/erp-accounting-2026-12.md).
export default async function BooksPage() {
  await requirePermission('accounting.view')
  return <AdminBooks />
}
