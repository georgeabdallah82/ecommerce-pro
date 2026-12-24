import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { json } from '@/lib/utils'
import { METHOD_LABELS, statement, utcDay, type PaymentMethod } from '@/lib/payables'
import { loadSupplierLedger, parseDay } from '@/lib/payables-server'
import { supplierKey } from '@/lib/suppliers'

const NO_STORE = { 'Cache-Control': 'no-store' }
const csvCell = (v: unknown) => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }

// A supplier's statement: ?supplier=<name>&from=YYYY-MM-DD&to=YYYY-MM-DD[&currency=USD][&format=csv].
export async function GET(req: Request) {
  try {
    await requirePermission('payables.view')
    const url = new URL(req.url)
    const key = supplierKey(url.searchParams.get('supplier') || '')
    if (!key) throw userError('Choose the supplier.', 400)
    const to = parseDay(url.searchParams.get('to'), 'The end date')
    const from = url.searchParams.get('from') ? parseDay(url.searchParams.get('from'), 'The start date') : new Date(utcDay(to) - 89 * 86_400_000)
    if (from > to) throw userError('The start date is after the end date.', 400)
    const { bills, payments } = await loadSupplierLedger(key)
    const currencies = [...new Set([...bills.map(b => b.currency), ...payments.map(p => p.currency)])].sort()
    const currency = (url.searchParams.get('currency') || currencies[0] || '').toUpperCase()
    const name = bills[0]?.supplierName || payments[0]?.supplierName || url.searchParams.get('supplier') || ''
    const result = statement(bills.filter(b => b.currency === currency), payments.filter(p => p.currency === currency), from, to)
    const range = { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }
    if (url.searchParams.get('format') === 'csv') {
      const money = (c: number) => (c / 100).toFixed(2)
      const rows = [['Date', 'Type', 'Number', 'Reference', 'Billed', 'Paid', 'Balance', 'Note'],
        [range.from, 'Opening balance', '', '', '', '', money(result.opening), ''],
        ...result.lines.map(l => [l.date, l.kind === 'BILL' ? 'Bill' : `Payment${l.method ? ` (${METHOD_LABELS[l.method as PaymentMethod] || l.method})` : ''}`, l.number, l.reference || '', l.billed ? money(l.billed) : '', l.paid ? money(l.paid) : '', money(l.balance), l.voided ? `Voided: ${l.voidReason || ''}` : '']),
        [range.to, 'Closing balance', '', '', money(result.billed), money(result.paid), money(result.closing), '']]
      const file = `statement-${key.replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${range.from}-to-${range.to}.csv`
      return new Response(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n', { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` } })
    }
    return json({ supplierName: name, supplierKey: key, currency, currencies, ...range, ...result }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to make the statement', 400, NO_STORE)
  }
}
