import type { TillReport } from '@/lib/pos-report-compute'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import type { Cell, Sheet } from '@/lib/xlsx'

// Reports › Till as tables, for the Excel workbook and the CSV downloads (components/till-report.tsx). Money in the
// store currency as numbers (dollars, not cents), so a spreadsheet can add them up.
const d = (cents: number | null) => cents === null ? '' : Math.round(cents) / 100

export function tillReportSheets(r: TillReport, label: { from: string; to: string; currency: string }): Sheet[] {
  const s = r.summary
  return [
    { name: 'Summary', rows: [
      ['Till report', `${label.from} to ${label.to}`], ['Currency', label.currency], [],
      ['Sales', s.sales], ['Gross sales', d(s.gross)], ['Discounts given', d(s.discounts)], ['Refunds', d(s.refunds)], ['Returns', s.refundCount],
      ['Net sales', d(s.net)], ['Average sale', d(s.average)], ['Items sold', s.items],
      ['Cost of goods', d(s.cost)], ['Gross profit', d(s.profit)], ['Margin %', s.margin ?? ''],
      ['Units sold with no cost entered', s.costMissingUnits], ['Pounds taken (LBP)', s.lbpTaken], [],
      ['Channel', 'Orders', 'Net sales', 'Net per order'],
      ['Till', r.channels.till.orders, d(r.channels.till.net), d(r.channels.till.average)],
      ['Online', r.channels.online.orders, d(r.channels.online.net), d(r.channels.online.average)],
      ['Till share %', r.channels.tillShare ?? ''],
    ] },
    { name: 'By day', rows: [['Day', 'Sales', 'Gross', 'Discounts', 'Refunds', 'Net', 'Average'], ...r.days.map(x => [x.day, x.sales, d(x.gross), d(x.discounts), d(x.refunds), d(x.net), d(x.average)] as Cell[])] },
    { name: 'Payment methods', rows: [['Paid by', 'Amount'], ...r.methods.map(x => [MONEY_LABEL[x.method] ?? x.method, d(x.amount)] as Cell[]), [], ['Refunded by', 'Amount'], ...r.refundMethods.map(x => [MONEY_LABEL[x.method] ?? x.method, d(x.amount)] as Cell[])] },
    { name: 'Cashiers', rows: [['Cashier', 'Sales', 'Gross', 'Discounts', 'Returns', 'Refunds', 'Net', 'Average'], ...r.cashiers.map(x => [x.name, x.sales, d(x.gross), d(x.discounts), x.refundCount, d(x.refunds), d(x.net), d(x.average)] as Cell[])] },
    { name: 'Registers', rows: [['Register', 'Sales', 'Gross', 'Returns', 'Refunds', 'Net', 'Average'], ...r.registers.map(x => [x.name, x.sales, d(x.gross), x.refundCount, d(x.refunds), d(x.net), d(x.average)] as Cell[])] },
    { name: 'Hours', rows: [['Hour', 'Sales', 'Gross'], ...r.hours.map(x => [`${String(x.hour).padStart(2, '0')}:00`, x.sales, d(x.gross)] as Cell[])] },
    { name: 'Products', rows: [['Product', 'Units sold', 'Units returned', 'Sales', 'Refunded', 'Net', 'Cost', 'Profit'], ...r.products.map(x => [x.name, x.units, x.returned, d(x.sales), d(x.refunded), d(x.net), d(x.cost), d(x.profit)] as Cell[])] },
  ]
}

// One table as CSV, for Excel or Google Sheets: a byte-order mark so accented names open right, and a cell that starts
// like a formula (= + - @) is written as text, so a product name can never run as a formula.
export function csvOf(rows: Cell[][]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'number') return String(v)
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n')
}
