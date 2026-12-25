import { csvCell } from '@/lib/csv'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { balanceSheet, day, profitAndLoss } from '@/lib/accounting'
import { lastSync, syncBooks } from '@/lib/accounting-sync'
import { accounts, balances, closeMonth, createManualEntry, journal, ledger, months, reopenMonth, reverseManualEntry, taxByMonth, vatRows } from '@/lib/accounting-server'
import { vatCsv, vatSummaryFrom } from '@/lib/vat-summary'
import { cashForecast } from '@/lib/cash-forecast-server'
import { monthPack } from '@/lib/month-pack'

const NO_STORE = { 'Cache-Control': 'no-store' }
const AUTO_SYNC_MS = 5 * 60_000
const validDay = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

function range(url: URL) {
  const today = day(new Date())
  const to = validDay(url.searchParams.get('to')) ? url.searchParams.get('to')! : today
  const from = validDay(url.searchParams.get('from')) ? url.searchParams.get('from')! : `${to.slice(0, 7)}-01`
  if (from > to) throw userError('The start date is after the end date.', 400)
  return { from, to }
}

// Admin > Finance > Books (docs/erp-accounting-2026-12.md).
// GET ?view=summary|journal|ledger|tax|vat|forecast (&from&to; ledger and vat: &format=csv) | pack (&month: an Excel file).
// POST { action: 'sync' | 'entry' | 'reverse' | 'close' | 'reopen' }.
export async function GET(req: Request) {
  try {
    const user = await requirePermission('accounting.view')
    const url = new URL(req.url)
    const { from, to } = range(url)
    const view = url.searchParams.get('view') || 'summary'
    if (view === 'journal') return json({ entries: await journal({ from, to, source: url.searchParams.get('source') || undefined, q: (url.searchParams.get('q') || '').slice(0, 60) || undefined }) }, { headers: NO_STORE })
    // The month-end pack for the accountant, as one Excel file (docs/month-end-pack-2026-12.md).
    if (view === 'pack') {
      const month = String(url.searchParams.get('month') || '')
      const { file } = await monthPack(month)
      return new Response(file as BodyInit, { headers: { ...NO_STORE, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="month-end-pack-${month}.xlsx"` } })
    }
    if (view === 'tax') return json({ months: await taxByMonth(from, to) }, { headers: NO_STORE })
    // The cash forecast for the next 12 weeks (docs/cash-forecast-2026-12.md).
    if (view === 'forecast') return json(await cashForecast(), { headers: NO_STORE })
    // The VAT summary for a filing period (docs/vat-summary-2026-12.md).
    if (view === 'vat') {
      const summary = vatSummaryFrom(await vatRows(from, to))
      if (url.searchParams.get('format') === 'csv') {
        const currency = await getStoreCurrency()
        return new Response(vatCsv(summary, from, to, currency).map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n', { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="vat-${from}-to-${to}.csv"` } })
      }
      return json({ ...summary, from, to }, { headers: NO_STORE })
    }
    if (view === 'ledger') {
      const result = await ledger(String(url.searchParams.get('account') || ''), from, to)
      if (url.searchParams.get('format') === 'csv') {
        const m = (c: number) => (c / 100).toFixed(2)
        const rows = [['Date', 'Entry', 'What', 'Debit', 'Credit', 'Balance'], [from, '', 'Opening balance', '', '', m(result.opening)], ...result.rows.map(r => [r.date, r.number, r.memo, r.debit ? m(r.debit) : '', r.credit ? m(r.credit) : '', m(r.balance)])]
        return new Response(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n', { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ledger-${result.account.code}-${from}-to-${to}.csv"` } })
      }
      return json(result, { headers: NO_STORE })
    }
    // Summary: bring the books up to date first when the last run is more than a few minutes old.
    let last = await lastSync()
    if (!last || Date.now() - Date.parse(last.ranAt) > AUTO_SYNC_MS) { await syncBooks(); last = await lastSync() }
    const [period, toDate, chart, monthList, currency] = await Promise.all([balances(from, to), balances(null, to), accounts(), months(), getStoreCurrency()])
    return json({
      from, to, currency, lastSync: last, accounts: chart, months: monthList,
      profitAndLoss: profitAndLoss(period), balanceSheet: balanceSheet(toDate),
      canManage: hasPermission(user, 'accounting.manage'), canReopen: hasPermission(user, 'accounting.reopen'),
    }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load the books', 500, NO_STORE)
  }
}

// The database refuses unbalanced, changed or closed-month entries (migration erp_accounting): say so plainly.
function guarded(e: unknown) {
  const message = e instanceof Error ? e.message : ''
  const m = /(The books for \d{4}-\d{2} are closed|A journal entry must balance[^"\n]*|Journal entries are never changed or deleted[^"\n]*)/.exec(message)
  return m ? userError(m[1], 409) : e
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw userError('The request was not valid.', 400)
    if (body.action === 'reopen') {
      const owner = await requirePermission('accounting.reopen')
      await assertRecentSignIn(owner)
      return json(await reopenMonth(owner, body.month), { headers: NO_STORE })
    }
    const actor = await requirePermission('accounting.manage')
    switch (body.action) {
      case 'sync': return json(await syncBooks({ full: body.full === true, actorId: actor.id }), { headers: NO_STORE })
      case 'entry':
        await assertRecentSignIn(actor)
        return json({ entry: await createManualEntry(actor, body) }, { status: 201, headers: NO_STORE })
      case 'reverse':
        await assertRecentSignIn(actor)
        return json({ entry: await reverseManualEntry(actor, String(body.id || '')) }, { headers: NO_STORE })
      case 'close':
        await assertRecentSignIn(actor)
        return json(await closeMonth(actor, body.month), { headers: NO_STORE })
      default: throw userError('Unknown action.', 400)
    }
  } catch (e) {
    return routeError(guarded(e), 'Unable to save', 400, NO_STORE)
  }
}
