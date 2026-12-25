// Supplier payables, the arithmetic (docs/erp-payables-2026-12.md). No database here: lib/payables-server.ts reads and
// writes, this works out what is paid, owed, overdue and on a statement from the rows, the same way every time.
//
// - A payment that names a bill pays that bill first; anything left over, and every payment that names none, pays the
//   supplier's oldest open bills (oldest issued first). What is still left after every bill is paid is credit: money
//   paid ahead, which the next bills use up.
// - A voided bill or payment counts for nothing (it still shows on the statement, struck through).
// - Money is in cents (whole numbers), per currency: a supplier billed in two currencies has two balances.

export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'OTHER'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
// RETURN is not a way to pay: it is the credit a return of goods leaves (lib/supplier-returns.ts), shown with the payments.
export const METHOD_LABELS: Record<PaymentMethod | 'RETURN', string> = { CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CARD: 'Card', CHEQUE: 'Cheque', OTHER: 'Other', RETURN: 'Returned goods' }

export const DEFAULT_TERMS_DAYS = 30
export const MAX_TERMS_DAYS = 365
export const TERMS_KEY = 'payables.terms'
// Whether receiving purchase order stock makes the supplier's bill by itself (on unless turned off).
export const AUTO_BILL_KEY = 'payables.billOnReceipt'

export type BillRow = { id: string; number: string; supplierKey: string; supplierName: string; currency: string; total: number; issuedOn: Date | string; dueOn: Date | string; createdAt?: Date | string; voidedAt?: Date | string | null; reference?: string | null; voidReason?: string | null; purchaseOrderId?: string | null; source?: string }
export type PaymentRow = { id: string; number: string; supplierKey: string; supplierName: string; currency: string; amount: number; paidOn: Date | string; createdAt?: Date | string; billId?: string | null; voidedAt?: Date | string | null; method?: string; reference?: string | null; voidReason?: string | null }

export type BillState = { id: string; total: number; paid: number; open: number; status: 'PAID' | 'PART_PAID' | 'OPEN' | 'VOID'; daysOverdue: number }
export type SupplierTotals = { supplierKey: string; supplierName: string; currency: string; billed: number; paid: number; owed: number; credit: number; overdue: number; aging: Aging; openBills: number; nextDue: string | null }
export type Aging = { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number }

const DAY = 86_400_000
const time = (d: Date | string | number) => new Date(d).getTime()
// Whole UTC days, so a bill due today is not overdue until tomorrow whatever the hour.
export const utcDay = (d: Date | string) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) }
export const daysLate = (dueOn: Date | string, asOf: Date | string) => Math.max(0, Math.round((utcDay(asOf) - utcDay(dueOn)) / DAY))
const oldestFirst = <T extends { createdAt?: Date | string }>(a: T, b: T, ka: Date | string, kb: Date | string) => time(ka) - time(kb) || time(a.createdAt ?? 0) - time(b.createdAt ?? 0)

// The due date from the issue date and the supplier's terms (whole days, 0 = due on the day).
export function dueDateFor(issuedOn: Date | string, termsDays: number) {
  const days = Math.min(MAX_TERMS_DAYS, Math.max(0, Math.trunc(Number(termsDays) || 0)))
  return new Date(utcDay(issuedOn) + days * DAY)
}

// Saved terms: { default: 30, suppliers: { "<supplierKey>": 45 } }. Anything unreadable falls back to the default.
export type Terms = { default: number; suppliers: Record<string, number> }
const clampTerms = (n: unknown, fallback: number) => { const v = Math.trunc(Number(n)); return Number.isFinite(v) && v >= 0 && v <= MAX_TERMS_DAYS ? v : fallback }
export function readTerms(value: string | null | undefined): Terms {
  let raw: any = {}
  try { raw = JSON.parse(value || '{}') } catch { raw = {} }
  const def = clampTerms(raw?.default, DEFAULT_TERMS_DAYS)
  const suppliers: Record<string, number> = {}
  if (raw?.suppliers && typeof raw.suppliers === 'object') for (const [k, v] of Object.entries(raw.suppliers)) {
    const key = String(k).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80)
    if (key) suppliers[key] = clampTerms(v, def)
  }
  return { default: def, suppliers }
}
export const termsFor = (terms: Terms, supplierKey: string) => terms.suppliers[supplierKey] ?? terms.default

// What each bill of ONE supplier in ONE currency has been paid, and the credit left over. Bills and payments of
// other suppliers or currencies must not be passed in together (allocateAll does the grouping).
export function allocate(bills: BillRow[], payments: PaymentRow[], asOf: Date | string = new Date()) {
  const states = new Map<string, BillState>()
  const live = bills.filter(b => !b.voidedAt).sort((a, b) => oldestFirst(a, b, a.issuedOn, b.issuedOn))
  for (const b of bills) states.set(b.id, { id: b.id, total: b.total, paid: 0, open: b.voidedAt ? 0 : b.total, status: b.voidedAt ? 'VOID' : 'OPEN', daysOverdue: 0 })
  let pool = 0
  const pay = (state: BillState, amount: number) => { const used = Math.min(amount, state.open); state.paid += used; state.open -= used; return amount - used }
  for (const p of payments.filter(p => !p.voidedAt).sort((a, b) => oldestFirst(a, b, a.paidOn, b.paidOn))) {
    const target = p.billId ? states.get(p.billId) : undefined
    pool += target && target.status !== 'VOID' ? pay(target, p.amount) : p.amount
  }
  for (const b of live) {
    if (pool <= 0) break
    pool = pay(states.get(b.id)!, pool)
  }
  for (const b of live) {
    const s = states.get(b.id)!
    s.status = s.open === 0 ? 'PAID' : s.paid > 0 ? 'PART_PAID' : 'OPEN'
    s.daysOverdue = s.open > 0 ? daysLate(b.dueOn, asOf) : 0
  }
  return { bills: states, credit: pool }
}

const groupKey = (supplierKey: string, currency: string) => `${supplierKey}\u0000${currency}`
const emptyAging = (): Aging => ({ current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 })
export function agingBucket(daysOverdue: number): keyof Aging {
  return daysOverdue <= 0 ? 'current' : daysOverdue <= 30 ? 'd1_30' : daysOverdue <= 60 ? 'd31_60' : daysOverdue <= 90 ? 'd61_90' : 'd90plus'
}

// Every supplier's totals (per currency), the most owed first, with the state of every bill.
export function allocateAll(bills: BillRow[], payments: PaymentRow[], asOf: Date | string = new Date()) {
  const groups = new Map<string, { bills: BillRow[]; payments: PaymentRow[]; name: string; supplierKey: string; currency: string; latest: number }>()
  const group = (key: string, name: string, currency: string, when: Date | string) => {
    const k = groupKey(key, currency)
    let g = groups.get(k)
    if (!g) groups.set(k, g = { bills: [], payments: [], name, supplierKey: key, currency, latest: 0 })
    // The most recent spelling of the name is the one shown.
    if (time(when) >= g.latest) { g.latest = time(when); g.name = name }
    return g
  }
  for (const b of bills) group(b.supplierKey, b.supplierName, b.currency, b.issuedOn).bills.push(b)
  for (const p of payments) group(p.supplierKey, p.supplierName, p.currency, p.paidOn).payments.push(p)
  const states = new Map<string, BillState>()
  const suppliers: SupplierTotals[] = []
  for (const g of groups.values()) {
    const { bills: s, credit } = allocate(g.bills, g.payments, asOf)
    const totals: SupplierTotals = { supplierKey: g.supplierKey, supplierName: g.name, currency: g.currency, billed: 0, paid: 0, owed: 0, credit, overdue: 0, aging: emptyAging(), openBills: 0, nextDue: null }
    for (const b of g.bills) {
      const st = s.get(b.id)!
      states.set(b.id, st)
      if (st.status === 'VOID') continue
      totals.billed += b.total
      totals.owed += st.open
      if (st.open > 0) {
        totals.openBills++
        totals.aging[agingBucket(st.daysOverdue)] += st.open
        if (st.daysOverdue > 0) totals.overdue += st.open
        const due = new Date(utcDay(b.dueOn)).toISOString().slice(0, 10)
        if (!totals.nextDue || due < totals.nextDue) totals.nextDue = due
      }
    }
    totals.paid = g.payments.filter(p => !p.voidedAt).reduce((n, p) => n + p.amount, 0)
    suppliers.push(totals)
  }
  suppliers.sort((a, b) => b.owed - a.owed || b.overdue - a.overdue || a.supplierName.localeCompare(b.supplierName))
  return { suppliers, bills: states }
}

// A supplier's statement for [from, to] (whole days, both included): what was owed before, every bill and payment in
// between with the running balance (+ owed more, - owed less), and what is owed at the end. Positive = the shop owes;
// negative = paid ahead. Voided rows are listed but change nothing.
export type StatementLine = { date: string; kind: 'BILL' | 'PAYMENT'; id: string; number: string; reference: string | null; method?: string; billed: number; paid: number; balance: number; voided: boolean; voidReason: string | null }
export function statement(bills: BillRow[], payments: PaymentRow[], from: Date | string, to: Date | string) {
  const start = utcDay(from), end = utcDay(to)
  type Ev = { at: number; created: number; line: Omit<StatementLine, 'balance'> }
  const events: Ev[] = [
    ...bills.map(b => ({ at: utcDay(b.issuedOn), created: time(b.createdAt ?? b.issuedOn), line: { date: new Date(utcDay(b.issuedOn)).toISOString().slice(0, 10), kind: 'BILL' as const, id: b.id, number: b.number, reference: b.reference ?? null, billed: b.voidedAt ? 0 : b.total, paid: 0, voided: !!b.voidedAt, voidReason: b.voidReason ?? null } })),
    ...payments.map(p => ({ at: utcDay(p.paidOn), created: time(p.createdAt ?? p.paidOn), line: { date: new Date(utcDay(p.paidOn)).toISOString().slice(0, 10), kind: 'PAYMENT' as const, id: p.id, number: p.number, reference: p.reference ?? null, method: p.method, billed: 0, paid: p.voidedAt ? 0 : p.amount, voided: !!p.voidedAt, voidReason: p.voidReason ?? null } })),
  ].sort((a, b) => a.at - b.at || a.created - b.created)
  let opening = 0
  for (const e of events) if (e.at < start) opening += e.line.billed - e.line.paid
  let balance = opening
  const lines: StatementLine[] = []
  for (const e of events) {
    if (e.at < start || e.at > end) continue
    balance += e.line.billed - e.line.paid
    lines.push({ ...e.line, balance })
  }
  return { opening, closing: balance, lines, billed: lines.reduce((n, l) => n + l.billed, 0), paid: lines.reduce((n, l) => n + l.paid, 0) }
}

// One bill's lines from what a purchase order receipt brought in: received quantity x the order's unit cost.
export type ReceiptLine = { productId: string; variantId: string | null; description: string; quantity: number; unitCost: number }
export function billLinesFromReceipt(lines: ReceiptLine[]) {
  return lines.filter(l => l.quantity > 0).map(l => ({ ...l, total: l.quantity * Math.max(0, l.unitCost) }))
}

// The largest total a bill or payment may have: the column is a 32-bit whole number of cents.
export const MAX_AMOUNT = 1_000_000_000

// The supplier's VAT on what arrived: the order's rate (basis points, 1100 = 11%) on the lines, rounded to the cent.
// Stock and cost averages stay at the order's unit costs; the VAT goes to VAT paid, to reclaim.
export function receiptVat(linesTotal: number, vatBps: number): number {
  if (!Number.isInteger(vatBps) || vatBps <= 0 || linesTotal <= 0) return 0
  return Math.round(linesTotal * Math.min(vatBps, 5000) / 10000)
}
