import { requirePermission } from '@/lib/auth'
import AdminBooksSetup from '@/components/admin-books-setup'

export const dynamic = 'force-dynamic'

// Admin > Finance > Books > Set up the books (docs/books-setup-2026-12.md). Loads from /api/admin/books/setup.
export default async function BooksSetupPage() {
  await requirePermission('accounting.view')
  return <AdminBooksSetup />
}
