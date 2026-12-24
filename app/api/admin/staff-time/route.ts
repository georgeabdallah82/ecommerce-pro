import { assertRecentSignIn, requirePermission, requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { addStint, clockIn, clockOut, correctStint, openStint, saveRates, staffReport } from '@/lib/staff-time'

const NO_STORE = { 'Cache-Control': 'no-store' }
const validDay = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

// Staff time (docs/erp-approvals-staff-time-2026-12.md). GET ?from&to: your own hours, or everyone's with
// staffTime.manage. POST { action: 'clock-in' | 'clock-out' } for yourself; 'correct' | 'add' | 'rates' for managers.
export async function GET(req: Request) {
  try {
    const user = await requireStaff()
    const url = new URL(req.url)
    const today = new Date().toISOString().slice(0, 10)
    const to = validDay(url.searchParams.get('to')) ? url.searchParams.get('to')! : today
    const from = validDay(url.searchParams.get('from')) ? url.searchParams.get('from')! : `${to.slice(0, 7)}-01`
    if (from > to) throw userError('The start date is after the end date.', 400)
    const manage = hasPermission(user, 'staffTime.manage')
    const [report, open, currency] = await Promise.all([
      staffReport(new Date(`${from}T00:00:00Z`), new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000), manage ? undefined : user.id),
      openStint(user.id), getStoreCurrency(),
    ])
    return json({ from, to, currency, me: { id: user.id, open }, canManage: manage, ...report }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load staff time', 500, NO_STORE)
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    if (body.action === 'clock-in' || body.action === 'clock-out') {
      const user = await requireStaff()
      return json({ entry: body.action === 'clock-in' ? await clockIn(user, body.note) : await clockOut(user) }, { headers: NO_STORE })
    }
    const manager = await requirePermission('staffTime.manage')
    await assertRecentSignIn(manager)
    switch (body.action) {
      case 'correct': return json({ entry: await correctStint(manager, String(body.id || ''), body) }, { headers: NO_STORE })
      case 'add': return json({ entry: await addStint(manager, body) }, { status: 201, headers: NO_STORE })
      case 'rates': return json({ rates: await saveRates(manager, body.rates) }, { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(e, 'Unable to save', 400, NO_STORE)
  }
}
