import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { MAX_BUDGET } from '@/lib/budgets'

// Budgets, the database side (docs/erp-budgets-assets-2026-12.md): a year's budget per income and expense account, and
// what the books show for the same months.

type Actor = { id: string }
const natural = (type: string, debit: number, credit: number) => type === 'INCOME' ? credit - debit : debit - credit

async function actualsFor(year: number) {
  const rows = await db.$queryRaw<{ accountId: string; month: number; d: bigint | null; c: bigint | null }[]>`
    SELECT l."accountId", extract(month from e."date")::int AS month, sum(l."debit") AS d, sum(l."credit") AS c
    FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
    WHERE e."date" >= ${new Date(Date.UTC(year, 0, 1))} AND e."date" < ${new Date(Date.UTC(year + 1, 0, 1))}
    GROUP BY 1, 2`
  return rows
}

export async function loadBudget(yearInput: unknown, now = new Date()) {
  const year = Number(yearInput) || now.getUTCFullYear()
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw userError('Choose a year.', 400)
  const [accounts, lines, actual, previous, currency] = await Promise.all([
    db.ledgerAccount.findMany({ where: { type: { in: ['INCOME', 'EXPENSE'] } }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true } }),
    db.budgetLine.findMany({ where: { year } }),
    actualsFor(year), actualsFor(year - 1), getStoreCurrency(),
  ])
  const grid = (rows: { accountId: string; month: number; d: bigint | null; c: bigint | null }[], id: string, type: string) => {
    const out = Array(12).fill(0) as number[]
    for (const r of rows) if (r.accountId === id) out[r.month - 1] = natural(type, Number(r.d || 0), Number(r.c || 0))
    return out
  }
  const monthsDone = year < now.getUTCFullYear() ? 12 : year > now.getUTCFullYear() ? 0 : now.getUTCMonth() + 1
  return {
    year, currency, monthsDone,
    rows: accounts.map(a => {
      const budget = Array(12).fill(0) as number[]
      for (const l of lines) if (l.accountId === a.id) budget[l.month - 1] = l.amount
      return { accountId: a.id, code: a.code, name: a.name, type: a.type as 'INCOME' | 'EXPENSE', budget, actual: grid(actual, a.id, a.type), lastYear: grid(previous, a.id, a.type) }
    }),
  }
}

// Save a year's budget: each account's 12 months. A month at 0 has no budget.
export async function saveBudget(actor: Actor, input: { year?: unknown; rows?: unknown }) {
  const year = Number(input.year)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw userError('Choose a year.', 400)
  const raw = Array.isArray(input.rows) ? input.rows.slice(0, 201) : []
  if (raw.length > 200) throw userError('Too many accounts.', 400)
  const accounts = new Map((await db.ledgerAccount.findMany({ where: { type: { in: ['INCOME', 'EXPENSE'] } }, select: { id: true } })).map(a => [a.id, a]))
  const rows = raw.map((r: any) => {
    const accountId = String(r?.accountId || '')
    if (!accounts.has(accountId)) throw userError('Budgets are for income and expense accounts only.', 400)
    const amounts = Array.isArray(r?.amounts) ? r.amounts.slice(0, 12).map(Number) : []
    if (amounts.length !== 12 || amounts.some((n: number) => !Number.isInteger(n) || n < 0 || n > MAX_BUDGET)) throw userError('Each month needs an amount from 0.', 400)
    return { accountId, amounts: amounts as number[] }
  })
  return db.$transaction(async tx => {
    let total = 0
    for (const r of rows) {
      await tx.budgetLine.deleteMany({ where: { year, accountId: r.accountId, amount: { gte: 0 } } })
      const data = r.amounts.map((amount, i) => ({ year, month: i + 1, accountId: r.accountId, amount, updatedById: actor.id })).filter(x => x.amount > 0)
      if (data.length) await tx.budgetLine.createMany({ data })
      total += r.amounts.reduce((n, a) => n + a, 0)
    }
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'budget.saved', entity: 'Budget', entityId: String(year), metadataJson: JSON.stringify({ year, accounts: rows.length, total }) } })
    return { year, accounts: rows.length }
  })
}
