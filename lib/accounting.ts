// The books, the arithmetic (docs/erp-accounting-2026-12.md). No database here: lib/accounting-sync.ts reads the shop's
// records and writes entries; this says what each record should have posted, the difference from what was posted, and
// the reports.
//
// Every posting is double-entry in the store's currency, whole cents. A record's "document" (an order's sale, a bill,
// a month of an expense...) has a key; the posting run compares what the document should have posted with what it
// already did and posts only the difference. So a first run posts everything, an edited order gets an adjustment
// entry, a voided bill gets a reversing one, and a repeated run posts nothing.

export type AccountKey =
  | 'cash' | 'bank' | 'card' | 'receivable' | 'stock'
  | 'payable' | 'prepaid' | 'credit' | 'tax'
  | 'equity' | 'drawings'
  | 'sales' | 'delivery' | 'discounts' | 'refunds'
  | 'cogs' | 'stock_adjustments' | 'running_costs' | 'supplier_costs' | 'petty_cash' | 'over_short' | 'loyalty' | 'bad_debts' | 'bank_charges' | 'depreciation' | 'rounding'
  | 'fixed_assets' | 'accumulated_depreciation' | 'asset_disposal' | 'vat_input' | 'wages' | 'staff_advances'

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE'
export type Line = { account: AccountKey; debit?: number; credit?: number }
// A document's wanted lines on its date. Empty lines = it should have posted nothing (a voided bill, a deleted expense).
export type Posting = { documentKey: string; source: string; date: string; memo: string; lines: Line[] }

export const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)

// Net per account (debit +, credit -).
export function net(lines: Line[]) {
  const out = new Map<AccountKey, number>()
  for (const l of lines) out.set(l.account, (out.get(l.account) || 0) + (l.debit || 0) - (l.credit || 0))
  return out
}

export function isBalanced(lines: Line[]) {
  return sum(lines.map(l => l.debit || 0)) === sum(lines.map(l => l.credit || 0))
}

// What still has to be posted for a document: wanted minus already posted, per account. Both are balanced, so the
// difference is too.
export function delta(wanted: Line[], posted: Map<string, number>): Line[] {
  const w = net(wanted)
  const keys = new Set<string>([...w.keys(), ...posted.keys()])
  const out: Line[] = []
  for (const k of [...keys].sort()) {
    const d = (w.get(k as AccountKey) || 0) - (posted.get(k) || 0)
    if (d > 0) out.push({ account: k as AccountKey, debit: d })
    else if (d < 0) out.push({ account: k as AccountKey, credit: -d })
  }
  return out
}

// The day an entry is dated: its own day, or (when that month is closed) the first open day: today.
export function entryDate(natural: string, closedMonths: Set<string>, today: string) {
  return closedMonths.has(natural.slice(0, 7)) ? { date: today, late: true } : { date: natural, late: false }
}

// ---------------------------------------------------------------- orders

const PREPAID_METHODS = new Set(['CARD', 'BANK_TRANSFER', 'WALLET'])
const PAID_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
// Where money taken by each way of paying sits.
export function methodAccount(method: string): AccountKey {
  switch (method) {
    case 'CASH': case 'CASH_LBP': case 'COD': return 'cash'
    case 'CARD': return 'card'
    case 'BANK_TRANSFER': case 'CHEQUE': case 'OTHER': return 'bank'
    case 'WALLET': case 'GIFT_CARD': case 'STORE_CREDIT': return 'credit'
    case 'ON_ACCOUNT': return 'receivable'
    case 'COINS': return 'loyalty'
    default: return 'rounding'
  }
}

export type OrderFacts = {
  id: string; orderNumber: string; channel: string | null; status: string; paymentStatus: string; paymentMethod: string
  subtotal: number; discountTotal: number; shippingTotal: number; taxTotal: number; grandTotal: number
  createdAt: Date | string; deliveredAt: Date | string | null; updatedAt: Date | string
  tendersJson: string | null
  items: { quantity: number; unitCost: number | null }[]
  refunds: { id: string; amount: number; provider: string; rawJson: string | null; createdAt: Date | string }[]
  restocks: { id: string; cost: number; date: Date | string }[]
}

function tenders(json: string | null): { method: string; amount: number }[] {
  try {
    const t = JSON.parse(json || '{}')?.tenders
    return Array.isArray(t) ? t.filter((x: any) => typeof x?.method === 'string' && Number.isInteger(x?.amount) && x.amount > 0).map((x: any) => ({ method: x.method, amount: x.amount })) : []
  } catch { return [] }
}
function refundParts(json: string | null): { method: string; amount: number }[] {
  try {
    const p = JSON.parse(json || '{}')?.parts
    return Array.isArray(p) ? p.filter((x: any) => typeof x?.method === 'string' && Number.isInteger(x?.amount) && x.amount > 0).map((x: any) => ({ method: x.method, amount: x.amount })) : []
  } catch { return [] }
}

// Every document an order makes: its prepayment (card or transfer paid before delivery), its sale and its cost of
// goods (when delivered, or at the till), each refund, each restock.
export function orderPostings(o: OrderFacts): Posting[] {
  const pos = o.channel === 'pos'
  const recognized = pos ? o.status !== 'CANCELLED' : o.status === 'DELIVERED' || o.status === 'REFUNDED'
  const prepaid = !pos && PREPAID_METHODS.has(o.paymentMethod) && PAID_STATUSES.has(o.paymentStatus)
  const paid = PAID_STATUSES.has(o.paymentStatus)
  const ref = `order ${o.orderNumber}`
  const out: Posting[] = []

  out.push({ documentKey: `order:${o.id}:payment`, source: 'payment', date: day(o.createdAt), memo: `Paid ahead for ${ref}`,
    lines: prepaid && o.grandTotal > 0 ? [{ account: methodAccount(o.paymentMethod), debit: o.grandTotal }, { account: 'prepaid', credit: o.grandTotal }] : [] })

  const saleLines: Line[] = []
  const cogsLines: Line[] = []
  if (recognized) {
    if (pos) {
      const t = tenders(o.tendersJson)
      for (const x of t) saleLines.push({ account: methodAccount(x.method), debit: x.amount })
      const paidIn = sum(t.map(x => x.amount))
      if (!t.length) saleLines.push({ account: 'cash', debit: o.grandTotal })
      else if (paidIn !== o.grandTotal) saleLines.push(paidIn < o.grandTotal ? { account: 'rounding', debit: o.grandTotal - paidIn } : { account: 'rounding', credit: paidIn - o.grandTotal })
    } else {
      const account: AccountKey = prepaid ? 'prepaid' : o.paymentMethod === 'COD' || o.paymentMethod === 'CASH' ? 'cash' : paid ? methodAccount(o.paymentMethod) : 'receivable'
      if (o.grandTotal > 0) saleLines.push({ account, debit: o.grandTotal })
    }
    if (o.discountTotal > 0) saleLines.push({ account: 'discounts', debit: o.discountTotal })
    if (o.subtotal > 0) saleLines.push({ account: 'sales', credit: o.subtotal })
    if (o.shippingTotal > 0) saleLines.push({ account: 'delivery', credit: o.shippingTotal })
    if (o.taxTotal > 0) saleLines.push({ account: 'tax', credit: o.taxTotal })
    // Totals that don't add up exactly (old orders, rounding) go to their own account, so the entry still balances.
    const gap = sum(saleLines.map(l => l.debit || 0)) - sum(saleLines.map(l => l.credit || 0))
    if (gap > 0) saleLines.push({ account: 'rounding', credit: gap })
    else if (gap < 0) saleLines.push({ account: 'rounding', debit: -gap })
    const cost = sum(o.items.map(i => (i.unitCost ?? 0) * i.quantity))
    if (cost > 0) cogsLines.push({ account: 'cogs', debit: cost }, { account: 'stock', credit: cost })
  }
  const saleDate = day(pos ? o.createdAt : o.deliveredAt ?? o.updatedAt)
  out.push({ documentKey: `order:${o.id}:sale`, source: 'sale', date: saleDate, memo: `Sale, ${ref}`, lines: saleLines.length > 1 ? saleLines : [] })
  out.push({ documentKey: `order:${o.id}:cogs`, source: 'sale', date: saleDate, memo: `Cost of goods, ${ref}`, lines: cogsLines })

  for (const r of o.refunds) {
    if (!(r.amount > 0)) continue
    const parts = refundParts(r.rawJson)
    const credits: Line[] = r.provider === 'wallet' ? [{ account: 'credit', credit: r.amount }]
      : parts.length && sum(parts.map(p => p.amount)) === r.amount ? parts.map(p => ({ account: methodAccount(p.method), credit: p.amount }))
      : [{ account: pos ? 'cash' : o.paymentMethod === 'COD' ? 'cash' : methodAccount(o.paymentMethod), credit: r.amount }]
    out.push({ documentKey: `order:${o.id}:refund:${r.id}`, source: 'refund', date: day(r.createdAt), memo: `Refund, ${ref}`,
      lines: [{ account: recognized ? 'refunds' : 'prepaid', debit: r.amount }, ...credits] })
  }
  for (const s of o.restocks) {
    out.push({ documentKey: `order:${o.id}:restock:${s.id}`, source: 'restock', date: day(s.date), memo: `Returned to stock, ${ref}`,
      lines: s.cost > 0 ? [{ account: 'stock', debit: s.cost }, { account: 'cogs', credit: s.cost }] : [] })
  }
  return out
}

// ---------------------------------------------------------------- supplier bills and payments

// VAT on a bill (docs/vat-summary-2026-12.md) is not a cost: it goes to VAT to reclaim.
export function billPosting(b: { id: string; number: string; supplierName: string; source: string; total: number; vatAmount?: number; issuedOn: Date | string; voidedAt: Date | string | null }): Posting {
  const vat = b.vatAmount ?? 0
  return { documentKey: `bill:${b.id}`, source: 'bill', date: day(b.voidedAt ?? b.issuedOn), memo: `${b.voidedAt ? 'Voided bill' : 'Bill'} ${b.number}, ${b.supplierName}`,
    lines: b.voidedAt ? [] : [{ account: b.source === 'PURCHASE_ORDER' ? 'stock' : 'supplier_costs', debit: b.total - vat }, ...(vat > 0 ? [{ account: 'vat_input' as const, debit: vat }] : []), { account: 'payable', credit: b.total }] }
}

export function supplierPaymentPosting(p: { id: string; number: string; supplierName: string; amount: number; method: string; paidOn: Date | string; voidedAt: Date | string | null }): Posting {
  return { documentKey: `spay:${p.id}`, source: 'supplier_payment', date: day(p.voidedAt ?? p.paidOn), memo: `${p.voidedAt ? 'Voided payment' : 'Payment'} ${p.number} to ${p.supplierName}`,
    // A return's credit moves no money: the return's own posting (supplierReturnPosting) takes it off what is owed.
    lines: p.voidedAt || p.method === 'RETURN' ? [] : [{ account: 'payable', debit: p.amount }, { account: p.method === 'CASH' ? 'cash' : 'bank', credit: p.amount }] }
}

// Goods sent back to a supplier (lib/supplier-returns.ts): what they still owe the shop comes off the payable, money they
// paid back goes to the till or bank; the goods leave stock (a purchase order's bill) or reduce supplier costs (a bill
// typed in by hand, as billPosting put them), and their VAT comes off VAT paid.
export function supplierReturnPosting(r: { id: string; number: string; supplierName: string; total: number; vatAmount: number; refundAmount: number; refundMethod: string | null; issuedOn: Date | string; billSource: string }): Posting {
  const goods = r.total - r.vatAmount
  return { documentKey: `sret:${r.id}`, source: 'supplier_return', date: day(r.issuedOn), memo: `Returned to ${r.supplierName}, ${r.number}`,
    lines: [
      ...(r.total - r.refundAmount > 0 ? [{ account: 'payable' as const, debit: r.total - r.refundAmount }] : []),
      ...(r.refundAmount > 0 ? [{ account: methodAccount(r.refundMethod || 'CASH'), debit: r.refundAmount }] : []),
      ...(goods > 0 ? [{ account: (r.billSource === 'PURCHASE_ORDER' ? 'stock' : 'supplier_costs') as AccountKey, credit: goods }] : []),
      ...(r.vatAmount > 0 ? [{ account: 'vat_input' as const, credit: r.vatAmount }] : []),
    ] }
}

// ---------------------------------------------------------------- payroll (lib/payroll.ts)

// An advance to a staff member: money out now, owed back by them until a payroll takes it back. Voided: nothing.
export function staffAdvancePosting(a: { id: string; amount: number; method: string; paidOn: Date | string; voidedAt: Date | string | null; name?: string }): Posting {
  return { documentKey: `advance:${a.id}`, source: 'staff_advance', date: day(a.voidedAt ?? a.paidOn), memo: `${a.voidedAt ? 'Voided advance' : 'Advance'}${a.name ? ` to ${a.name}` : ''}`,
    lines: a.voidedAt ? [] : [{ account: 'staff_advances', debit: a.amount }, { account: a.method === 'CASH' ? 'cash' : 'bank', credit: a.amount }] }
}

// A paid payroll: wages (pay, commission and bonuses, less deductions), advances taken back, the rest paid out.
export function payrollPosting(r: { id: string; month: string; method: string | null; paidOn: Date | string | null; lines: { base: number; commission: number; bonus: number; deductions: number; advance: number; net: number }[] }): Posting {
  const wages = sum(r.lines.map(l => l.base + l.commission + l.bonus - l.deductions))
  const advances = sum(r.lines.map(l => l.advance))
  const net = sum(r.lines.map(l => l.net))
  return { documentKey: `payroll:${r.id}`, source: 'payroll', date: day(r.paidOn ?? new Date()), memo: `Payroll ${r.month}`,
    lines: !r.paidOn ? [] : [
      ...(wages > 0 ? [{ account: 'wages' as const, debit: wages }] : []),
      ...(advances > 0 ? [{ account: 'staff_advances' as const, credit: advances }] : []),
      ...(net > 0 ? [{ account: (r.method === 'CASH' ? 'cash' : 'bank') as AccountKey, credit: net }] : []),
    ] }
}

// ---------------------------------------------------------------- running costs (Reports > Profit > expenses)

// One document per month a monthly cost is due (on its start day, or the month's last day if shorter), or one for a
// one-off, up to today. Paid from the bank.
export function expensePostings(e: { id: string; name: string; amount: number; monthly: boolean; startsOn: Date | string; endsOn: Date | string | null }, today: string): Posting[] {
  const start = day(e.startsOn)
  if (e.amount <= 0 || start > today) return []
  const line = (date: string, key: string): Posting => ({ documentKey: `expense:${e.id}:${key}`, source: 'expense', date, memo: e.name, lines: [{ account: 'running_costs', debit: e.amount }, { account: 'bank', credit: e.amount }] })
  if (!e.monthly) return [line(start, 'once')]
  const last = e.endsOn && day(e.endsOn) < today ? day(e.endsOn) : today
  const out: Posting[] = []
  const dom = Number(start.slice(8, 10))
  let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7))
  for (let guard = 0; guard < 600; guard++) {
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const date = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, len)).padStart(2, '0')}`
    if (date > last) break
    out.push(line(date, date.slice(0, 7)))
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

// ---------------------------------------------------------------- the till's drawer

export function cashMovementPosting(c: { id: string; type: string; amount: number; reason: string; createdAt: Date | string }): Posting {
  const a = Math.abs(c.amount)
  const pair: [AccountKey, AccountKey] | null =
    c.type === 'CASH_IN' ? ['cash', 'equity']
    : c.type === 'CASH_OUT' || c.type === 'PETTY_CASH' ? ['petty_cash', 'cash']
    : c.type === 'DEPOSIT' ? ['bank', 'cash']
    : c.type === 'WITHDRAWAL' ? ['drawings', 'cash']
    : c.type === 'ADJUSTMENT' ? (c.amount >= 0 ? ['cash', 'over_short'] : ['over_short', 'cash'])
    : null
  return { documentKey: `cash:${c.id}`, source: 'cash_movement', date: day(c.createdAt), memo: `Till: ${c.reason}`.slice(0, 200),
    lines: pair && a > 0 ? [{ account: pair[0], debit: a }, { account: pair[1], credit: a }] : [] }
}

export function shiftClosePosting(s: { id: string; closedAt: Date | string; expectedUsd: number | null; countedUsd: number | null }): Posting {
  const diff = s.countedUsd !== null && s.expectedUsd !== null ? s.countedUsd - s.expectedUsd : 0
  return { documentKey: `shift:${s.id}:close`, source: 'shift', date: day(s.closedAt), memo: diff > 0 ? 'Till over at closing' : 'Till short at closing',
    lines: diff > 0 ? [{ account: 'cash', debit: diff }, { account: 'over_short', credit: diff }] : diff < 0 ? [{ account: 'over_short', debit: -diff }, { account: 'cash', credit: -diff }] : [] }
}

export function accountPaymentPosting(e: { id: string; amount: number; method: string | null; createdAt: Date | string }): Posting {
  const a = Math.abs(e.amount)
  return { documentKey: `acctpay:${e.id}`, source: 'account_payment', date: day(e.createdAt), memo: 'Customer paid their account',
    lines: a > 0 ? [{ account: methodAccount(e.method || 'CASH'), debit: a }, { account: 'receivable', credit: a }] : [] }
}

// ---------------------------------------------------------------- customer invoices and write-offs (lib/receivables-server.ts)

// An invoice is a sale made outside the till: the customer owes it, the shop earned it. Voided, it posts nothing (the
// run reverses what it had posted, on the day it was voided).
// Its VAT (docs/vat-summary-2026-12.md) is owed to the state, not earned: it goes to Tax collected.
export function invoicePosting(i: { id: string; number: string; total: number; vatAmount?: number; issuedOn: Date | string; voidedAt: Date | string | null }): Posting {
  const vat = i.vatAmount ?? 0
  return { documentKey: `invoice:${i.id}`, source: 'customer_invoice', date: day(i.voidedAt ?? i.issuedOn), memo: `${i.voidedAt ? 'Voided invoice' : 'Invoice'} ${i.number}`,
    lines: i.voidedAt ? [] : [{ account: 'receivable', debit: i.total }, { account: 'sales', credit: i.total - vat }, ...(vat > 0 ? [{ account: 'tax' as const, credit: vat }] : [])] }
}

// A credit note (docs/credit-notes-2026-12.md): the sale and its VAT taken back; the customer owes that much less.
export function creditNotePosting(c: { id: string; number: string; total: number; vatAmount: number; issuedOn: Date | string }): Posting {
  return { documentKey: `creditnote:${c.id}`, source: 'credit_note', date: day(c.issuedOn), memo: `Credit note ${c.number}`,
    lines: [{ account: 'sales', debit: c.total - c.vatAmount }, ...(c.vatAmount > 0 ? [{ account: 'tax' as const, debit: c.vatAmount }] : []), { account: 'receivable', credit: c.total }] }
}

// Money given back to a customer who had credit (a credit note paid out): out of the till, the bank or the card account.
export function accountPayoutPosting(e: { id: string; amount: number; method: string | null; createdAt: Date | string }): Posting {
  const a = Math.abs(e.amount)
  return { documentKey: `acctpayout:${e.id}`, source: 'account_payout', date: day(e.createdAt), memo: 'Money given back to a customer',
    lines: a > 0 ? [{ account: 'receivable', debit: a }, { account: methodAccount(e.method || 'CASH'), credit: a }] : [] }
}

// Owed money the shop gave up on: an expense, and the customer owes that much less.
export function writeOffPosting(e: { id: string; amount: number; createdAt: Date | string }): Posting {
  const a = Math.abs(e.amount)
  return { documentKey: `writeoff:${e.id}`, source: 'bad_debt', date: day(e.createdAt), memo: 'Customer balance written off',
    lines: a > 0 ? [{ account: 'bad_debts', debit: a }, { account: 'receivable', credit: a }] : [] }
}

// ---------------------------------------------------------------- stock adjustments (lib/stock-control-server.ts)

// Stock found or missing, at the average cost when it was adjusted: a stock take posts as one document, any other
// adjustment (a correction, damage, expired stock written off) as its own. value is signed: + found, - missing.
export function stockAdjustmentPosting(a: { documentKey: string; date: Date | string; memo: string; value: number }): Posting {
  const v = Math.abs(a.value)
  return { documentKey: a.documentKey, source: 'stock_adjustment', date: day(a.date), memo: a.memo,
    lines: !v ? [] : a.value > 0 ? [{ account: 'stock', debit: v }, { account: 'stock_adjustments', credit: v }] : [{ account: 'stock_adjustments', debit: v }, { account: 'stock', credit: v }] }
}

// The documents those movements make: one per stock take (referenceId stocktake:<id>), one per other adjustment.
export function stockAdjustmentDocuments(moves: { id: string; quantity: number; unitCost: number | null; referenceId: string | null; reason: string | null; createdAt: Date | string }[]) {
  const docs = new Map<string, { documentKey: string; date: Date | string; memo: string; value: number }>()
  for (const m of moves) {
    if (m.unitCost == null) continue
    const take = m.referenceId?.startsWith('stocktake:') ? m.referenceId : null
    const key = take ?? `invmove:${m.id}`
    const doc = docs.get(key) ?? { documentKey: key, date: m.createdAt, memo: take ? (m.reason || 'Stock take').slice(0, 120) : `Stock adjusted: ${(m.reason || 'adjustment').slice(0, 100)}`, value: 0 }
    doc.value += m.quantity * m.unitCost
    if (new Date(m.createdAt) > new Date(doc.date)) doc.date = m.createdAt
    docs.set(key, doc)
  }
  return [...docs.values()].map(stockAdjustmentPosting)
}

// ---------------------------------------------------------------- reports

export type Balance = { accountId: string; code: string; name: string; type: AccountType; debit: number; credit: number }
// A balance's sign as the account is normally read: assets and expenses debit, the rest credit.
export const natural = (b: { type: AccountType; debit: number; credit: number }) => b.type === 'ASSET' || b.type === 'EXPENSE' ? b.debit - b.credit : b.credit - b.debit

export function profitAndLoss(balances: Balance[]) {
  const income = balances.filter(b => b.type === 'INCOME').map(b => ({ ...b, amount: natural(b) }))
  const expenses = balances.filter(b => b.type === 'EXPENSE').map(b => ({ ...b, amount: natural(b) }))
  const totalIncome = sum(income.map(b => b.amount))
  const cogs = sum(expenses.filter(b => b.code.startsWith('5')).map(b => b.amount))
  const totalExpenses = sum(expenses.map(b => b.amount))
  return { income, expenses, totalIncome, cogs, grossProfit: totalIncome - cogs, totalExpenses, netProfit: totalIncome - totalExpenses }
}

// As of a day: what the shop has, owes, and the owner's share. Profit not yet closed into equity shows as "Profit to
// date"; assets always equal liabilities + equity + profit to date.
export function balanceSheet(balances: Balance[]) {
  const pick = (t: AccountType) => balances.filter(b => b.type === t).map(b => ({ ...b, amount: natural(b) }))
  const assets = pick('ASSET'), liabilities = pick('LIABILITY'), equity = pick('EQUITY')
  const profit = profitAndLoss(balances).netProfit
  const totalAssets = sum(assets.map(b => b.amount)), totalLiabilities = sum(liabilities.map(b => b.amount)), totalEquity = sum(equity.map(b => b.amount)) + profit
  return { assets, liabilities, equity, profitToDate: profit, totalAssets, totalLiabilities, totalEquity, balanced: totalAssets === totalLiabilities + totalEquity }
}

// One account's lines in date order, with the running balance read the account's natural way.
export function accountLedger(type: AccountType, opening: number, rows: { date: string; number: string; memo: string; debit: number; credit: number }[]) {
  let balance = opening
  return rows.map(r => { balance += type === 'ASSET' || type === 'EXPENSE' ? r.debit - r.credit : r.credit - r.debit; return { ...r, balance } })
}

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
