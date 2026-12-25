import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { MONTH, balanceSheet, profitAndLoss, type Balance } from '@/lib/accounting'
import { balances, vatRows } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { vatSummaryFrom } from '@/lib/vat-summary'
import { openItems, termsOf, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { allocateAll, type BillRow, type PaymentRow } from '@/lib/payables'
import { buildXlsx, type Cell, type Sheet } from '@/lib/xlsx'

// The month-end pack for the accountant (docs/month-end-pack-2026-12.md): one Excel file per month, from the books.
// Amounts are numbers in the store's currency (not cents), so the accountant can add them up in Excel.
// Who owes what is worked out as at the month's last day, so it matches the balance sheet in the same file.

export const JOURNAL_LINE_CAP = 50_000
const amt = (cents: number) => Math.round(cents) / 100

export type PackInput = {
  shop: string; currency: string; month: string; from: string; to: string; generatedAt: string; closed: boolean
  period: Balance[]; toDate: Balance[]
  journal: { date: string; number: string; memo: string; source: string; code: string; account: string; debit: number; credit: number }[]
  vat: ReturnType<typeof vatSummaryFrom>
  customers: { name: string; owed: number; overdue: number; current: number; d30: number; d60: number; d90: number; over90: number }[]
  suppliers: { name: string; owed: number; overdue: number; current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number }[]
}

export function monthPackSheets(p: PackInput): Sheet[] {
  const pl = profitAndLoss(p.period), bs = balanceSheet(p.toDate)
  const cash = p.toDate.filter(b => ['1000', '1010', '1020'].includes(b.code)).reduce((n, b) => n + (b.debit - b.credit), 0)
  const owedToUs = p.customers.reduce((n, c) => n + c.owed, 0), weOwe = p.suppliers.reduce((n, s) => n + s.owed, 0)
  const summary: Cell[][] = [
    [`${p.shop}: month-end pack`], [`${p.month} (${p.from} to ${p.to})`, p.closed ? 'Month closed in the books' : 'Month not closed yet: figures can still change'],
    [`Amounts in ${p.currency}`, `Made ${p.generatedAt}`], [],
    ['Sales and other income', amt(pl.totalIncome)], ['Cost of goods sold', amt(pl.cogs)], ['Gross profit', amt(pl.grossProfit)],
    ['All expenses', amt(pl.totalExpenses)], ['Net profit for the month', amt(pl.netProfit)], [],
    [`At ${p.to}`], ['Cash, bank and card payments to receive', amt(cash)], ['Customers owe', amt(owedToUs)], ['Owed to suppliers', amt(weOwe)],
    [p.vat.toPay >= 0 ? 'VAT to pay for the month' : 'VAT to reclaim for the month', amt(Math.abs(p.vat.toPay))], [],
    ['Assets equal liabilities + equity + profit to date', bs.balanced ? 'Yes' : 'No: check the books'],
  ]
  const plRows: Cell[][] = [['Profit and loss', `${p.from} to ${p.to}`], [], ['Code', 'Account', 'Amount'], ['Income']]
  for (const b of pl.income.filter(b => b.amount !== 0)) plRows.push([b.code, b.name, amt(b.amount)])
  plRows.push(['', 'Total income', amt(pl.totalIncome)], [], ['Expenses'])
  for (const b of pl.expenses.filter(b => b.amount !== 0)) plRows.push([b.code, b.name, amt(b.amount)])
  plRows.push(['', 'Total expenses', amt(pl.totalExpenses)], [], ['', 'Gross profit', amt(pl.grossProfit)], ['', 'Net profit', amt(pl.netProfit)])
  const bsRows: Cell[][] = [['Balance sheet', `at ${p.to}`], [], ['Code', 'Account', 'Amount']]
  const part = (title: string, rows: { code: string; name: string; amount: number }[], total: number) => { bsRows.push([title]); for (const b of rows.filter(b => b.amount !== 0)) bsRows.push([b.code, b.name, amt(b.amount)]); bsRows.push(['', `Total ${title.toLowerCase()}`, amt(total)], []) }
  part('Assets', bs.assets, bs.totalAssets)
  part('Liabilities', bs.liabilities, bs.totalLiabilities)
  bsRows.push(['Equity'])
  for (const b of bs.equity.filter(b => b.amount !== 0)) bsRows.push([b.code, b.name, amt(b.amount)])
  bsRows.push(['', 'Profit to date (not yet closed into equity)', amt(bs.profitToDate)], ['', 'Total equity', amt(bs.totalEquity)], [], ['', 'Liabilities + equity', amt(bs.totalLiabilities + bs.totalEquity)])
  const opening = new Map(p.toDate.map(b => [b.code, b]))
  const tbRows: Cell[][] = [['Trial balance', `${p.month}`], [], ['Code', 'Account', 'Type', 'Debits in the month', 'Credits in the month', `Balance at ${p.to} (debit +, credit -)`]]
  for (const b of p.period) {
    const end = opening.get(b.code)
    const balance = end ? end.debit - end.credit : 0
    if (!b.debit && !b.credit && !balance) continue
    tbRows.push([b.code, b.name, b.type, amt(b.debit), amt(b.credit), amt(balance)])
  }
  tbRows.push(['', 'Totals', '', amt(p.period.reduce((n, b) => n + b.debit, 0)), amt(p.period.reduce((n, b) => n + b.credit, 0)), ''])
  const jRows: Cell[][] = [['Date', 'Entry', 'What', 'From', 'Code', 'Account', 'Debit', 'Credit'], ...p.journal.map(j => [j.date, j.number, j.memo, j.source, j.code, j.account, j.debit ? amt(j.debit) : null, j.credit ? amt(j.credit) : null])]
  const vRows: Cell[][] = [['VAT summary', `${p.from} to ${p.to}`], [], ['VAT collected', 'Amount'], ...p.vat.collected.map(r => [r.name, amt(r.amount)]), ['Total collected', amt(p.vat.totalCollected)], [], ['VAT paid', 'Amount'], ...p.vat.paid.map(r => [r.name, amt(r.amount)]), ['Total paid', amt(p.vat.totalPaid)], [], [p.vat.toPay >= 0 ? 'VAT to pay' : 'VAT to reclaim', amt(Math.abs(p.vat.toPay))]]
  const cRows: Cell[][] = [[`Customers who owe, at ${p.to}`], [], ['Customer', 'Owes', 'Not due', '1-30 days late', '31-60', '61-90', 'Over 90', 'Overdue'], ...p.customers.map(c => [c.name, amt(c.owed), amt(c.current), amt(c.d30), amt(c.d60), amt(c.d90), amt(c.over90), amt(c.overdue)]), ['Total', amt(owedToUs), '', '', '', '', '', amt(p.customers.reduce((n, c) => n + c.overdue, 0))]]
  const sRows: Cell[][] = [[`Owed to suppliers, at ${p.to}`], [], ['Supplier', 'Owed', 'Not due', '1-30 days late', '31-60', '61-90', 'Over 90', 'Overdue'], ...p.suppliers.map(s => [s.name, amt(s.owed), amt(s.current), amt(s.d1_30), amt(s.d31_60), amt(s.d61_90), amt(s.d90plus), amt(s.overdue)]), ['Total', amt(weOwe), '', '', '', '', '', amt(p.suppliers.reduce((n, s) => n + s.overdue, 0))]]
  return [
    { name: 'Summary', rows: summary }, { name: 'Profit and loss', rows: plRows }, { name: 'Balance sheet', rows: bsRows }, { name: 'Trial balance', rows: tbRows },
    { name: 'Journal', rows: jRows }, { name: 'VAT', rows: vRows }, { name: 'Customers owe', rows: cRows }, { name: 'Owed to suppliers', rows: sRows },
  ]
}

const lastDay = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }

// Everything for one month, read from the books (brought up to date first) and the accounts.
export async function monthPack(month: string, now = new Date()) {
  if (!MONTH.test(month)) throw userError('Choose a month.', 400)
  if (month > now.toISOString().slice(0, 7)) throw userError('That month has not started yet.', 400)
  await syncBooks()
  const from = `${month}-01`, to = lastDay(month)
  const end = new Date(`${to}T23:59:59.999Z`)
  const currency = await getStoreCurrency()
  const [period, toDate, vat, lines, closed, identity, entries, invoices, accounts, bills, payments] = await Promise.all([
    balances(from, to), balances(null, to), vatRows(from, to),
    db.journalLine.findMany({
      where: { entry: { date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } } },
      select: { debit: true, credit: true, account: { select: { code: true, name: true } }, entry: { select: { number: true, date: true, memo: true, source: true, createdAt: true } } },
      orderBy: [{ entry: { date: 'asc' } }, { entry: { createdAt: 'asc' } }], take: JOURNAL_LINE_CAP + 1,
    }),
    db.accountingPeriodClose.findUnique({ where: { month } }),
    getStoreIdentity(),
    // Customer accounts as they stood at the end of the month. An invoice's charge is dated by the invoice (it can be
    // issued with an earlier date than the day it was entered) and the entry voiding it by the void; an invoice voided
    // after the month still counts. Everything else is dated by when it was written.
    db.customerAccountEntry.findMany({ where: { currency, OR: [{ createdAt: { lte: end } }, { invoiceId: { not: null } }] }, select: { id: true, userId: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true, clientRef: true } }),
    db.customerInvoice.findMany({ where: { issuedOn: { lte: end } }, select: { id: true, userId: true, number: true, dueOn: true, issuedOn: true, voidedAt: true } }),
    db.customerAccount.findMany({ select: { userId: true, termsDays: true } }),
    db.supplierBill.findMany({ where: { currency, issuedOn: { lte: end } }, select: { id: true, number: true, supplierKey: true, supplierName: true, currency: true, total: true, issuedOn: true, dueOn: true, createdAt: true, voidedAt: true } }),
    db.supplierPayment.findMany({ where: { currency, paidOn: { lte: end } }, select: { id: true, number: true, supplierKey: true, supplierName: true, currency: true, amount: true, paidOn: true, createdAt: true, billId: true, voidedAt: true, method: true } }),
  ])
  if (lines.length > JOURNAL_LINE_CAP) throw userError(`This month has more than ${JOURNAL_LINE_CAP.toLocaleString('en-US')} journal lines, more than one file can hold.`, 400)
  const asAt = <T extends { voidedAt: Date | null }>(r: T) => ({ ...r, voidedAt: r.voidedAt && r.voidedAt <= end ? r.voidedAt : null })
  const invoiceById = new Map(invoices.map(i => [i.id, i]))
  const datedAt = (e: (typeof entries)[number]): Date | null => {
    const inv = e.invoiceId ? invoiceById.get(e.invoiceId) : undefined
    if (e.invoiceId && !inv) return e.type === 'PAYMENT' || e.type === 'CREDIT_NOTE' ? e.createdAt : null // an invoice issued after the month
    if (inv && e.type === 'CHARGE') return inv.issuedOn
    if (inv && e.clientRef === `invvoid:${inv.id}`) return inv.voidedAt ?? e.createdAt
    return e.createdAt
  }
  const byUser = new Map<string, EntryRow[]>()
  for (const raw of entries) {
    const at = datedAt(raw)
    if (!at || at > end) continue
    const e = { ...raw, createdAt: at }
    const l = byUser.get(e.userId) ?? []; l.push(e as EntryRow); byUser.set(e.userId, l) }
  const ids = [...byUser.keys()]
  const names = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []
  const customers = ids.map(id => {
    const r = openItems(byUser.get(id)!, invoices.filter(i => i.userId === id).map(asAt) as InvoiceRow[], termsOf(accounts.find(a => a.userId === id)?.termsDays ?? 30), end)
    const u = names.find(x => x.id === id)
    return { name: u?.name?.trim() || u?.email || 'Customer', owed: r.owed, overdue: r.overdue, current: r.buckets.current, d30: r.buckets.d30, d60: r.buckets.d60, d90: r.buckets.d90, over90: r.buckets.over90 }
  }).filter(c => c.owed > 0).sort((a, b) => b.owed - a.owed)
  const suppliers = allocateAll(bills.map(asAt) as BillRow[], payments.map(asAt) as PaymentRow[], end).suppliers
    .filter(s => s.owed > 0).map(s => ({ name: s.supplierName, owed: s.owed, overdue: s.overdue, current: s.aging.current, d1_30: s.aging.d1_30, d31_60: s.aging.d31_60, d61_90: s.aging.d61_90, d90plus: s.aging.d90plus })).sort((a, b) => b.owed - a.owed)
  const input: PackInput = {
    shop: identity.name, currency, month, from, to, generatedAt: now.toISOString().replace('T', ' ').slice(0, 16) + ' UTC', closed: !!closed,
    period, toDate, vat: vatSummaryFrom(vat),
    journal: lines.map(l => ({ date: l.entry.date.toISOString().slice(0, 10), number: l.entry.number, memo: l.entry.memo, source: l.entry.source, code: l.account.code, account: l.account.name, debit: l.debit, credit: l.credit })),
    customers, suppliers,
  }
  return { input, file: buildXlsx(monthPackSheets(input)) }
}
