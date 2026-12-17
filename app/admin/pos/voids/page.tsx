import { requirePermission } from '@/lib/auth'
import { getStoreTimezone } from '@/lib/store-timezone'
import { zonedDayKey } from '@/lib/admin-datetime'
import AdminPosHistory from '@/components/admin-pos-history'

export const metadata = { title: 'Void history' }
export const dynamic = 'force-dynamic'

// Admin › POS › Void history (lib/pos-voids.ts, docs/pos-staff-voids-2026-12.md). Needs reports.view.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission('reports.view')
  const today = zonedDayKey(new Date(), await getStoreTimezone())
  const p = await searchParams
  const day = (v?: string) => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined
  return <AdminPosHistory list="voids" today={today} initial={{ from: day(p.from), to: day(p.to), cashier: p.cashier, register: p.register, method: p.method, type: p.type, q: p.q }}/>
}
