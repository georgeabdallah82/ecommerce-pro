import { requirePermission } from '@/lib/auth'
import { getStoreTimezone } from '@/lib/store-timezone'
import { zonedDayKey } from '@/lib/admin-datetime'
import AdminPosHistory from '@/components/admin-pos-history'

export const metadata = { title: 'Closed invoices' }
export const dynamic = 'force-dynamic'

// Admin › POS › Closed invoices (lib/pos-history.ts, docs/pos-hub-2026-12.md). Needs reports.view.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission('reports.view')
  const today = zonedDayKey(new Date(), await getStoreTimezone())
  const p = await searchParams
  const day = (v?: string) => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined
  return <AdminPosHistory list="invoices" today={today} initial={{ from: day(p.from), to: day(p.to), cashier: p.cashier, register: p.register, method: p.method, type: p.type, q: p.q }}/>
}
