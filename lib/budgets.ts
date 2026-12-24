// Budgets, the arithmetic (docs/erp-budgets-assets-2026-12.md). Client-safe: no database.
// A budget is set for income and expense accounts, month by month, in the account's natural direction (income as
// earned, expenses as spent), so it reads straight against the books.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MAX_BUDGET = 1_000_000_000

// A year's amount spread over 12 months, the cents left over going to the first months, so the months add up exactly.
export function spread(annual: number) {
  const base = Math.floor(annual / 12), rest = annual - base * 12
  return Array.from({ length: 12 }, (_, i) => base + (i < rest ? 1 : 0))
}

// Last year's actuals as next year's budget, changed by a percentage and rounded to whole dollars.
export function fromActuals(actuals: number[], percent: number) {
  return actuals.map(a => Math.max(0, Math.round((a * (1 + percent / 100)) / 100) * 100))
}

// How an account is doing against its budget. For income, more than budget is good; for expenses, less is.
export function variance(type: 'INCOME' | 'EXPENSE', budget: number, actual: number) {
  const diff = actual - budget
  const good = type === 'INCOME' ? diff >= 0 : diff <= 0
  return { diff, good, used: budget > 0 ? Math.round((actual / budget) * 100) : null }
}

export const sumTo = (amounts: number[], monthsDone: number) => amounts.slice(0, monthsDone).reduce((n, a) => n + a, 0)
