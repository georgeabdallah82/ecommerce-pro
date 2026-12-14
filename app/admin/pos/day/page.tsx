import { requirePermission } from '@/lib/auth'
import { getStoreTimezone } from '@/lib/store-timezone'
import { zonedDayKey } from '@/lib/admin-datetime'
import { DAY_RE } from '@/lib/pos-activity'
import AdminPosDay from '@/components/admin-pos-day'

export const metadata = { title: 'POS day report' }
export const dynamic = 'force-dynamic'

// Admin › POS › Day report (lib/pos-activity.ts, docs/pos-day-report-2026-12.md): one day at the POS in full. Needs
// reports.view, like Reports › POS.
export default async function PosDayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requirePermission('reports.view')
  const timezone = await getStoreTimezone()
  const today = zonedDayKey(new Date(), timezone)
  const asked = (await searchParams).date
  return <AdminPosDay initialDay={asked && DAY_RE.test(asked) ? asked : today} today={today}/>
}
