import type { AccountKey, Posting } from '@/lib/accounting'

// Fixed assets, the arithmetic (docs/erp-budgets-assets-2026-12.md). Client-safe: no database.
// Straight line: (cost - salvage value) spread evenly over the useful life, one share a month, starting the month after
// the purchase; the last month takes the rounding so the total is exact. No depreciation in or after the month it is
// sold or scrapped. A month is posted once it has ended.

export const PAID_FROM = ['bank', 'cash', 'payable', 'equity', 'supplier_costs'] as const
export type PaidFrom = typeof PAID_FROM[number]
export const PAID_FROM_LABEL: Record<PaidFrom, string> = {
  bank: 'Paid from the bank', cash: 'Paid in cash', payable: 'Owed to the supplier (no bill entered)',
  equity: 'The owner\'s, or owned before the books', supplier_costs: 'Already entered as a supplier bill',
}
export type AssetRow = { id: string; number: string; name: string; purchasedOn: Date | string; cost: number; salvageValue: number; usefulLifeMonths: number; paidFrom: string; disposedOn: Date | string | null; disposalProceeds: number | null; disposalTo: string | null; voidedAt: Date | string | null }

const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
export const monthOf = (d: Date | string) => ymd(d).slice(0, 7)
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  return t.toISOString().slice(0, 7)
}
export const monthEnd = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }

// Every month of the asset's life with its share, the total so far and what it is still worth.
export function schedule(a: Pick<AssetRow, 'purchasedOn' | 'cost' | 'salvageValue' | 'usefulLifeMonths' | 'disposedOn'>) {
  const base = a.cost - a.salvageValue
  const each = Math.floor(base / a.usefulLifeMonths)
  const start = addMonths(monthOf(a.purchasedOn), 1)
  const stop = a.disposedOn ? monthOf(a.disposedOn) : null
  const rows: { month: string; amount: number; accumulated: number; bookValue: number }[] = []
  let acc = 0
  for (let i = 0; i < a.usefulLifeMonths; i++) {
    const month = addMonths(start, i)
    if (stop && month >= stop) break
    const amount = i === a.usefulLifeMonths - 1 ? base - each * (a.usefulLifeMonths - 1) : each
    acc += amount
    rows.push({ month, amount, accumulated: acc, bookValue: a.cost - acc })
  }
  return rows
}

// Where it stands on a day: depreciation of the months ended by then.
export function standing(a: AssetRow, today: Date | string = new Date()) {
  const t = ymd(today)
  const all = schedule(a)
  const done = all.filter(r => monthEnd(r.month) <= t)
  const accumulated = done.length ? done[done.length - 1].accumulated : 0
  const sold = !!a.disposedOn
  return {
    accumulated, bookValue: sold || a.voidedAt ? 0 : a.cost - accumulated, monthly: all[0]?.amount ?? 0,
    monthsLeft: sold ? 0 : all.length - done.length, fullyDepreciated: !sold && done.length === all.length && all.length === a.usefulLifeMonths,
    thisYear: done.filter(r => r.month.startsWith(t.slice(0, 4))).reduce((n, r) => n + r.amount, 0),
    status: a.voidedAt ? 'VOID' as const : sold ? 'DISPOSED' as const : 'IN_USE' as const,
  }
}

// What the books should hold for an asset, as documents the posting run compares with what is posted
// (lib/accounting-sync.ts): bought, each ended month's depreciation, sold or scrapped. Voided: every one of them empty,
// so whatever was posted is reversed.
export function assetPostings(a: AssetRow, today: Date | string = new Date()): Posting[] {
  const t = ymd(today)
  const key = `asset:${a.id}`
  const all = schedule({ ...a, disposedOn: a.voidedAt ? null : a.disposedOn })
  const ended = all.filter(r => monthEnd(r.month) <= t)
  const voided = !!a.voidedAt
  const out: Posting[] = [{ documentKey: `${key}:buy`, source: 'fixed_asset', date: ymd(a.purchasedOn), memo: `${voided ? 'Voided asset' : 'Asset bought'} ${a.number}, ${a.name}`.slice(0, 200),
    lines: voided ? [] : [{ account: 'fixed_assets', debit: a.cost }, { account: a.paidFrom as AccountKey, credit: a.cost }] }]
  for (const r of ended) out.push({ documentKey: `${key}:dep:${r.month}`, source: 'depreciation', date: monthEnd(r.month), memo: `Depreciation ${r.month}: ${a.number}, ${a.name}`.slice(0, 200),
    lines: voided || !r.amount ? [] : [{ account: 'depreciation', debit: r.amount }, { account: 'accumulated_depreciation', credit: r.amount }] })
  if (a.disposedOn || voided) {
    const acc = ended.length ? ended[ended.length - 1].accumulated : 0
    const proceeds = a.disposalProceeds ?? 0
    const gap = a.cost - acc - proceeds // + a loss, - a gain
    const lines: Posting['lines'] = voided || !a.disposedOn ? [] : [
      ...(acc ? [{ account: 'accumulated_depreciation' as AccountKey, debit: acc }] : []),
      ...(proceeds ? [{ account: (a.disposalTo || 'cash') as AccountKey, debit: proceeds }] : []),
      ...(gap > 0 ? [{ account: 'asset_disposal' as AccountKey, debit: gap }] : gap < 0 ? [{ account: 'asset_disposal' as AccountKey, credit: -gap }] : []),
      { account: 'fixed_assets', credit: a.cost },
    ]
    out.push({ documentKey: `${key}:dispose`, source: 'fixed_asset', date: a.disposedOn ? ymd(a.disposedOn) : ymd(a.purchasedOn), memo: `${proceeds ? 'Asset sold' : 'Asset scrapped'} ${a.number}, ${a.name}`.slice(0, 200), lines })
  }
  return out
}
