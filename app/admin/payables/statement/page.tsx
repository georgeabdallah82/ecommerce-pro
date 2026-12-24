import { requirePermission } from '@/lib/auth'
import SupplierStatement from '@/components/admin-supplier-statement'

export const dynamic = 'force-dynamic'

export default async function SupplierStatementPage({ searchParams }: { searchParams: Promise<{ supplier?: string; currency?: string }> }) {
  await requirePermission('payables.view')
  const { supplier = '', currency = '' } = await searchParams
  return <SupplierStatement supplier={supplier.slice(0, 80)} currency={currency.slice(0, 3)} />
}
