// The weekly report's "Money and stock" section (docs/weekly-finance-alerts-2026-12.md). Client-safe: no database.
// What the owner should act on, from the finance screens: customers who are late paying, supplier bills past due,
// stock that has expired or soon will, accounts over budget, and bank statement lines not yet matched. A part the shop
// doesn't use yet (no bank statement imported, no budget set) is left out rather than shown as zero.

export type WeeklyFinanceInput = {
  currency: string
  customers?: { overdue: number; overdueCustomers: number; over90: number } | null
  suppliers?: { overdue: number; overdueSuppliers: number } | null
  expiry?: { expiredUnits: number; expiredValue: number; soonUnits: number; soonValue: number } | null
  budget?: { overAccounts: { name: string; over: number }[]; through: string } | null
  bank?: { unmatched: number; reconciledThrough: string | null } | null
}
export type FinanceLine = { label: string; value: string; bad: boolean; path: string }
export type WeeklyFinance = { lines: FinanceLine[]; allClear: boolean }

const fmt = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function weeklyFinance(i: WeeklyFinanceInput): WeeklyFinance | null {
  const m = (c: number) => fmt(c, i.currency)
  const lines: FinanceLine[] = []
  if (i.customers) lines.push(i.customers.overdue > 0
    ? { label: 'Customers late paying', value: `${m(i.customers.overdue)} from ${plural(i.customers.overdueCustomers, 'customer')}${i.customers.over90 ? ` (${m(i.customers.over90)} over 90 days)` : ''}`, bad: true, path: '/receivables' }
    : { label: 'Customers late paying', value: 'None', bad: false, path: '/receivables' })
  if (i.suppliers) lines.push(i.suppliers.overdue > 0
    ? { label: 'Supplier bills past due', value: `${m(i.suppliers.overdue)} to ${plural(i.suppliers.overdueSuppliers, 'supplier')}`, bad: true, path: '/payables' }
    : { label: 'Supplier bills past due', value: 'None', bad: false, path: '/payables' })
  if (i.expiry) {
    lines.push(i.expiry.expiredUnits > 0
      ? { label: 'Expired stock on the shelf', value: `${plural(i.expiry.expiredUnits, 'unit')}, ${m(i.expiry.expiredValue)} at cost`, bad: true, path: '/inventory/expiry' }
      : { label: 'Expired stock on the shelf', value: 'None', bad: false, path: '/inventory/expiry' })
    if (i.expiry.soonUnits > 0) lines.push({ label: 'Expiring within 30 days', value: `${plural(i.expiry.soonUnits, 'unit')}, ${m(i.expiry.soonValue)} at cost`, bad: false, path: '/inventory/expiry' })
  }
  if (i.budget) {
    const over = [...i.budget.overAccounts].sort((a, b) => b.over - a.over)
    lines.push(over.length
      ? { label: `Over budget (${i.budget.through})`, value: `${over.slice(0, 3).map(a => `${a.name} +${m(a.over)}`).join(', ')}${over.length > 3 ? `, and ${over.length - 3} more` : ''}`, bad: true, path: '/budgets' }
      : { label: `Over budget (${i.budget.through})`, value: 'Nothing', bad: false, path: '/budgets' })
  }
  if (i.bank) lines.push(i.bank.unmatched > 0
    ? { label: 'Bank lines to match', value: `${plural(i.bank.unmatched, 'line')}${i.bank.reconciledThrough ? `; reconciled up to ${i.bank.reconciledThrough}` : '; never reconciled'}`, bad: true, path: '/bank' }
    : { label: 'Bank lines to match', value: i.bank.reconciledThrough ? `None; reconciled up to ${i.bank.reconciledThrough}` : 'None', bad: false, path: '/bank' })
  if (!lines.length) return null
  return { lines, allClear: lines.every(l => !l.bad) }
}
