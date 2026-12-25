import { upcomingPayroll } from '@/lib/payroll'
import { monthLabel } from '@/lib/payroll-math'
import { db } from '@/lib/prisma'
import { getStoreCurrency } from '@/lib/store-currency'
import { loadPayables } from '@/lib/payables-server'
import { allocateAll } from '@/lib/payables'
import { DAY, openItems, termsOf, utcDay, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { nextRepeatDate } from '@/lib/repeat-invoices'
import { dueDateFor, readTerms, termsFor, TERMS_KEY } from '@/lib/payables'
import { buildForecast, monthlyDates, type FlowItem } from '@/lib/cash-forecast'

// The cash forecast's items, from the shop's own records (docs/cash-forecast-2026-12.md), in the store's currency.
const ymd = (d: Date | number) => new Date(d).toISOString().slice(0, 10)

export async function cashForecast(now = new Date(), weeks = 12) {
  const today = ymd(utcDay(now))
  const horizon = ymd(utcDay(now) + weeks * 7 * DAY)
  const currency = await getStoreCurrency()
  const [cashRows, accounts, entries, invoices, repeats, payables, expenses, repeatBills, supplierTerms] = await Promise.all([
    // Cash now: what the books hold in the till, the bank and card payments still to arrive.
    db.$queryRaw<{ total: bigint | null }[]>`SELECT sum(l."debit") - sum(l."credit") AS total FROM "JournalLine" l JOIN "LedgerAccount" a ON a."id" = l."accountId" JOIN "JournalEntry" e ON e."id" = l."entryId" WHERE a."systemKey" IN ('cash', 'bank', 'card') AND e."date" <= ${new Date(utcDay(now))}`,
    db.customerAccount.findMany({ select: { userId: true, termsDays: true } }),
    db.customerAccountEntry.findMany({ where: { currency }, select: { id: true, userId: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    db.customerInvoice.findMany({ where: { currency }, select: { id: true, userId: true, number: true, dueOn: true, voidedAt: true } }),
    db.repeatInvoice.findMany({ where: { status: 'active', currency, nextOn: { lte: new Date(utc(horizon)) } }, select: { userId: true, total: true, nextOn: true, everyMonths: true, dayOfMonth: true, endOn: true } }),
    loadPayables(),
    db.expense.findMany({ where: { currency }, select: { name: true, amount: true, monthly: true, startsOn: true, endsOn: true } }),
    db.repeatBill.findMany({ where: { status: 'active', currency, nextOn: { lte: new Date(utc(horizon)) } }, select: { supplierName: true, supplierKey: true, description: true, total: true, nextOn: true, everyMonths: true, dayOfMonth: true, endOn: true } }),
    db.setting.findUnique({ where: { key: TERMS_KEY }, select: { value: true } }),
  ])
  const terms = new Map(accounts.map(a => [a.userId, termsOf(a.termsDays)]))
  const ids = [...new Set([...entries.map(e => e.userId), ...repeats.map(r => r.userId)])]
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []
  const nameOf = (id: string) => { const u = users.find(x => x.id === id); return u?.name?.trim() || u?.email || 'A customer' }

  const inflows: FlowItem[] = []
  const byUser = new Map<string, { entries: EntryRow[]; invoices: InvoiceRow[] }>()
  for (const e of entries) { const g = byUser.get(e.userId) ?? { entries: [], invoices: [] }; g.entries.push(e as EntryRow); byUser.set(e.userId, g) }
  for (const i of invoices) { const g = byUser.get(i.userId); if (g) g.invoices.push(i as InvoiceRow) }
  for (const [userId, g] of byUser) {
    const r = openItems(g.entries, g.invoices, terms.get(userId) ?? termsOf(30), now)
    for (const item of r.items) inflows.push({ date: item.dueOn.slice(0, 10), amount: item.open, label: `${nameOf(userId)}${item.invoiceNumber ? `, invoice ${item.invoiceNumber}` : ''}`, kind: 'customer', late: item.overdueDays > 0 })
  }
  // Repeat invoices still to be made, paid by the customer's terms.
  for (const r of repeats) {
    let on = r.nextOn
    for (let guard = 0; guard < 60 && on.getTime() <= utc(horizon) && (!r.endOn || on <= r.endOn); guard++) {
      inflows.push({ date: ymd(on.getTime() + (terms.get(r.userId) ?? termsOf(30)) * DAY), amount: r.total, label: `${nameOf(r.userId)}, repeat invoice of ${ymd(on)}`, kind: 'repeat' })
      on = nextRepeatDate(on, r.everyMonths, r.dayOfMonth)
    }
  }

  const outflows: FlowItem[] = []
  const { bills } = allocateAll(payables.bills, payables.payments, now)
  for (const b of payables.bills) {
    const st = bills.get(b.id)
    if (!st || st.open <= 0 || b.currency !== currency) continue
    outflows.push({ date: ymd(utcDay(b.dueOn)), amount: st.open, label: `${b.supplierName}, bill ${b.number}`, kind: 'bill', late: st.daysOverdue > 0 })
  }
  // Repeat supplier bills still to be made (docs/repeat-bills-2026-12.md), due by the supplier's terms. Once made, each
  // is an ordinary bill, counted above.
  const terms2 = readTerms(supplierTerms?.value)
  for (const r of repeatBills) {
    let on = r.nextOn
    for (let guard = 0; guard < 60 && on.getTime() <= utc(horizon) && (!r.endOn || on <= r.endOn); guard++) {
      outflows.push({ date: ymd(utcDay(dueDateFor(on, termsFor(terms2, r.supplierKey)))), amount: r.total, label: `${r.supplierName}, ${r.description} (${ymd(on)})`, kind: 'repeatBill' })
      on = nextRepeatDate(on, r.everyMonths, r.dayOfMonth)
    }
  }
  for (const e of expenses) {
    const start = ymd(e.startsOn), end = e.endsOn ? ymd(e.endsOn) : null
    const dates = e.monthly ? monthlyDates(start, end, today, horizon) : start >= today && start <= horizon ? [start] : []
    for (const d of dates) outflows.push({ date: d, amount: e.amount, label: e.name, kind: 'cost' })
  }
  // Salaries still to pay (docs/payroll-2026-12.md): each month's payroll on its last day, until it is paid.
  for (const p of await upcomingPayroll(new Date(`${today}T12:00:00Z`), Math.ceil(weeks / 4) + 1)) {
    const d = ymd(p.on.getTime())
    if (d >= today && d <= horizon) outflows.push({ date: d, amount: p.amount, label: `Payroll for ${monthLabel(p.month)}`, kind: 'payroll' })
  }

  const opening = Number(cashRows[0]?.total ?? 0)
  return { currency, today, ...buildForecast(today, opening, inflows, outflows, weeks) }
}

const utc = (s: string) => Date.parse(`${s}T00:00:00Z`)
