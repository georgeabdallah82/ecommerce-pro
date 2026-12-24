import { db } from '@/lib/prisma'
import { getStoreCurrency } from '@/lib/store-currency'
import { loadReceivables } from '@/lib/receivables-server'
import { loadPayables } from '@/lib/payables-server'
import { allocateAll } from '@/lib/payables'
import { loadBatches } from '@/lib/stock-control-server'
import { loadBudget } from '@/lib/budgets-server'
import { MONTHS, sumTo } from '@/lib/budgets'
import { weeklyFinance, type WeeklyFinanceInput } from '@/lib/weekly-finance'

// Gathers the weekly report's "Money and stock" section (lib/weekly-finance.ts). Each part is read on its own: one
// failing is left out (and logged) rather than stopping the report.
async function part<T>(name: string, read: () => Promise<T>): Promise<T | null> {
  try { return await read() } catch (error) { console.error(`[weekly] ${name} failed`, error); return null }
}

export async function weekFinance(now = new Date()) {
  const currency = await getStoreCurrency()
  const [customers, suppliers, expiry, budget, bank] = await Promise.all([
    part('customers', async () => {
      const r = await loadReceivables(now)
      return r.rows.length ? { overdue: r.totals.overdue, overdueCustomers: r.totals.overdueCustomers, over90: r.totals.buckets.over90 } : null
    }),
    part('suppliers', async () => {
      const { bills, payments } = await loadPayables()
      if (!bills.length) return null
      const owing = allocateAll(bills, payments, now).suppliers.filter(s => s.currency === currency && s.overdue > 0)
      return { overdue: owing.reduce((n, s) => n + s.overdue, 0), overdueSuppliers: owing.length }
    }),
    part('expiry', async () => {
      const b = await loadBatches(now)
      if (!b.rows.length) return null
      // Not named "t": the translation check reads calls to a function of that name as storefront text.
      const inBucket = (k: string) => b.totals.find(x => x.bucket === k) ?? { units: 0, value: 0 }
      const expired = inBucket('expired'), soon = inBucket('d30')
      return { expiredUnits: expired.units, expiredValue: expired.value, soonUnits: soon.units, soonValue: soon.value }
    }),
    part('budget', async () => {
      const b = await loadBudget(now.getUTCFullYear(), now)
      if (!b.rows.some(r => r.budget.some(x => x > 0)) || !b.monthsDone) return null
      const over = b.rows.filter(r => r.type === 'EXPENSE').map(r => ({ name: r.name, budget: sumTo(r.budget, b.monthsDone), actual: sumTo(r.actual, b.monthsDone) }))
        .filter(r => r.budget > 0 && r.actual > r.budget).map(r => ({ name: r.name, over: r.actual - r.budget }))
      return { overAccounts: over, through: `Jan to ${MONTHS[b.monthsDone - 1]}` }
    }),
    part('bank', async () => {
      const lines = await db.bankStatementLine.count()
      if (!lines) return null
      const [open, last] = await Promise.all([
        db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "BankStatementLine" s WHERE s."amount" <> coalesce((SELECT sum(m."amount") FROM "BankMatch" m WHERE m."statementLineId" = s."id"), 0)`,
        db.bankReconciliation.findFirst({ orderBy: { throughDate: 'desc' }, select: { throughDate: true } }),
      ])
      return { unmatched: Number(open[0]?.n ?? 0), reconciledThrough: last ? last.throughDate.toISOString().slice(0, 10) : null }
    }),
  ])
  return weeklyFinance({ currency, customers, suppliers, expiry, budget, bank } satisfies WeeklyFinanceInput)
}
