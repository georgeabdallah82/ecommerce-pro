// The VAT summary for a filing period (docs/vat-summary-2026-12.md), read from the books so it always agrees with them:
// - VAT collected: what was put on the Tax collected account (website and till sales, customer invoices), less what
//   refunds and corrections took back off;
// - VAT paid: what was put on VAT to reclaim (supplier bills), less corrections;
// - to pay = collected - paid. Below zero, it is VAT to reclaim or carry forward.
// Press "Bring up to date" in the Books first, so the latest records are in.

export type VatRow = { account: 'tax' | 'vat_input'; source: string; credit: number; debit: number }

const SOURCE_NAMES: Record<string, string> = {
  sale: 'Website and till sales', refund: 'Refunds', customer_invoice: 'Customer invoices', bill: 'Supplier bills',
  credit_note: 'Credit notes', supplier_return: 'Returns to suppliers', manual: 'Manual entries', opening: 'Opening balances',
}
export const sourceName = (s: string) => SOURCE_NAMES[s] ?? s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

export function vatSummaryFrom(rows: VatRow[]) {
  const collected = rows.filter(r => r.account === 'tax').map(r => ({ source: r.source, name: sourceName(r.source), amount: r.credit - r.debit })).filter(r => r.amount !== 0)
  const paid = rows.filter(r => r.account === 'vat_input').map(r => ({ source: r.source, name: sourceName(r.source), amount: r.debit - r.credit })).filter(r => r.amount !== 0)
  const totalCollected = collected.reduce((n, r) => n + r.amount, 0)
  const totalPaid = paid.reduce((n, r) => n + r.amount, 0)
  return { collected, paid, totalCollected, totalPaid, toPay: totalCollected - totalPaid }
}

// The calendar quarter a day is in, as its first and last day (YYYY-MM-DD).
export function quarterOf(day: string) {
  const [y, m] = day.split('-').map(Number)
  const q = Math.floor((m - 1) / 3)
  const from = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`
  const last = new Date(Date.UTC(y, q * 3 + 3, 0)).getUTCDate()
  return { from, to: `${y}-${String(q * 3 + 3).padStart(2, '0')}-${last}`, label: `Q${q + 1} ${y}` }
}

export function vatCsv(s: ReturnType<typeof vatSummaryFrom>, from: string, to: string, currency: string) {
  const amt = (c: number) => (c / 100).toFixed(2)
  const rows: (string | number)[][] = [['VAT summary', `${from} to ${to}`, currency], [], ['VAT collected', 'Amount']]
  for (const r of s.collected) rows.push([r.name, amt(r.amount)])
  rows.push(['Total collected', amt(s.totalCollected)], [], ['VAT paid', 'Amount'])
  for (const r of s.paid) rows.push([r.name, amt(r.amount)])
  rows.push(['Total paid', amt(s.totalPaid)], [], [s.toPay >= 0 ? 'VAT to pay' : 'VAT to reclaim', amt(Math.abs(s.toPay))])
  return rows
}
