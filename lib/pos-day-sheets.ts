import type { PosDayReport } from '@/lib/pos-activity'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import { tillReportSheets } from '@/lib/pos-report-sheets'
import type { Cell, Sheet } from '@/lib/xlsx'

// The POS day report (lib/pos-activity.ts) as tables, for the Excel workbook: everything on the page, plus one row per
// item sold so a spreadsheet can sort and filter. Money as numbers in the store currency (dollars, not cents).
const d = (cents: number | null | undefined) => cents === null || cents === undefined ? '' : Math.round(cents) / 100
const method = (m: string) => MONEY_LABEL[m] ?? m
const paid = (list: { method: string; amount: number; lbp: number | null }[]) => list.map(t => t.method === 'CASH_LBP' ? `${method(t.method)} ${t.lbp ?? 0} LBP` : `${method(t.method)} ${d(t.amount)}`).join(' + ')

export function posDaySheets(r: PosDayReport, at: (iso: string | null) => string): Sheet[] {
  const t = r.totals
  const diffTotal = r.shifts.reduce((n, s) => n + (s.difference?.cents ?? 0), 0)
  const aggregates = tillReportSheets(r.summary, { from: r.day, to: r.day, currency: r.currency }).filter(s => ['Payment methods', 'Cashiers', 'Registers', 'Hours', 'Products'].includes(s.name))
  return [
    { name: 'Day', rows: [
      ['POS day report', r.day], ['Currency', r.currency], ['Times in', r.timezone], [],
      ['Sales', t.sales], ['Total sold', d(t.gross)], ['Average sale', d(t.average)], ['Items sold', t.units], ['Discounts given', d(t.discounts)],
      ['Returns', t.returns], ['Refunds', d(t.refunds)], ['Items returned', t.unitsReturned], ['Of which damaged', t.damaged], ['Net sales', d(t.net)],
      ['Pounds taken (LBP)', t.lbpTaken], ['Gross profit', d(r.summary.summary.profit)], ['Margin %', r.summary.summary.margin ?? ''],
      ['Shifts', r.shifts.length], ['Drawer differences (net)', d(diffTotal)], ['Manager approvals', r.approvals.length], ['Rate changes', r.rateChanges.length],
    ] },
    { name: 'Shifts', rows: [
      ['Register', 'Cashier', 'Status', 'Opened', 'Closed', 'Float $', 'Float LBP', 'Sales', 'Total', 'Refunds', 'Net', 'Expected $', 'Expected LBP', 'Counted $', 'Counted LBP', 'Difference $', 'Difference LBP', 'Difference (all, $)', 'Closed by', 'Approved by', 'Note'],
      ...r.shifts.map(s => [s.register, s.cashier, s.status, at(s.openedAt), at(s.closedAt), d(s.opening.usd), s.opening.lbp, s.sales, d(s.total), d(s.refunds), d(s.net),
        s.counted ? d(s.expected.usd) : '', s.counted ? s.expected.lbp : '', s.counted ? d(s.counted.usd) : '', s.counted ? s.counted.lbp : '',
        s.difference ? d(s.difference.usd) : '', s.difference ? s.difference.lbp : '', s.difference ? d(s.difference.cents) : '', s.closedBy ?? '', s.closeApprovedBy ?? '', s.note ?? ''] as Cell[]),
    ] },
    { name: 'Sales', rows: [
      ['Time', 'Sale', 'Cashier', 'Register', 'Customer', 'Items', 'Subtotal', 'Discount', 'Total', 'Paid by', 'Rate', 'Discount approved by', 'Price changes', 'Price change approved by', 'Exchange from'],
      ...r.sales.map(s => [at(s.at), s.number, s.cashier ?? '', s.register ?? '', s.customer ? (s.customer.name || s.customer.email || '') : '', s.units, d(s.subtotal), d(s.discount), d(s.total), paid(s.tenders), s.rate ?? '',
        s.discountApprovedBy ?? '', s.overrides.map(o => `${o.name} ${d(o.from)} → ${d(o.to)} (${o.reason})`).join('; '), s.overrideApprovedBy ?? '', s.exchangeFrom ?? ''] as Cell[]),
    ] },
    { name: 'Items sold', rows: [
      ['Time', 'Sale', 'Cashier', 'Product', 'SKU', 'Quantity', 'Unit price', 'Line total'],
      ...r.sales.flatMap(s => s.items.map(i => [at(s.at), s.number, s.cashier ?? '', i.name, i.sku ?? '', i.quantity, d(i.unitPrice), d(i.total)] as Cell[])),
    ] },
    { name: 'Returns', rows: [
      ['Time', 'Sale', 'Cashier', 'Register', 'Reason', 'Items', 'Refund', 'Refunded by', 'Approved by'],
      ...r.returns.map(x => [at(x.at), x.orderNumber ?? '', x.cashier ?? '', x.register ?? '', x.reason, x.items.map(i => `${i.quantity} × ${i.name}${i.condition === 'DAMAGED' ? ' (damaged)' : ''}`).join('; '), d(x.amount), paid(x.refund), x.approvedBy ?? ''] as Cell[]),
    ] },
    { name: 'Cash in and out', rows: [
      ['Time', 'Register', 'Cashier', 'What', 'Currency', 'Amount', 'Reason', 'Approved by'],
      ...r.movements.map(m => [at(m.at), m.register ?? '', m.cashier ?? '', m.label, m.currency, m.currency === 'USD' ? d(m.amount) : m.amount, m.reason, m.approvedBy ?? ''] as Cell[]),
    ] },
    { name: 'Approvals', rows: [['Time', 'What', 'Amount', 'Cashier', 'Approved by'], ...r.approvals.map(a => [at(a.at), a.what, d(a.amount), a.cashier ?? '', a.approvedBy ?? ''] as Cell[])] },
    { name: 'Rate changes', rows: [['Time', 'LBP per $', 'Set by', 'Note'], ...r.rateChanges.map(x => [at(x.at), x.lbpPerUsd, x.by ?? '', x.note ?? ''] as Cell[])] },
    { name: 'Timeline', rows: [['Time', 'What', 'Amount'], ...r.timeline.map(e => [at(e.at), e.text, d(e.amount)] as Cell[])] },
    ...aggregates,
  ]
}
