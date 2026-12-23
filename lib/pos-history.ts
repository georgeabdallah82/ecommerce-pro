import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreTimezone } from '@/lib/store-timezone'
import { addCalendarDays, zonedMidnight } from '@/lib/admin-datetime'
import { DAY_RE, activityTotals, approvalsOf, loadActivity, registerMoves, type ApprovalKind } from '@/lib/pos-activity'
import { differenceCents } from '@/lib/pos-shift'
import { voidsBetween } from '@/lib/pos-voids'

// Admin › POS: closed invoices, closed returns, payments and the manager activity log over any dates
// (docs/pos-hub-2026-12.md). Read only, reports.view. Built on the same rows as the day report (lib/pos-activity.ts),
// so a day here and the day report always agree.
export const HISTORY_MAX_DAYS = 92
export const HISTORY_KINDS = ['invoices', 'returns', 'payments', 'activity', 'voids'] as const
export type HistoryKind = typeof HISTORY_KINDS[number]
export type HistoryFilter = { from: string; to: string; cashier?: string; register?: string; method?: string; kind?: string; q?: string }

export function historyRange(from: string, to: string) {
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || Number.isNaN(Date.parse(`${from}T00:00:00Z`)) || Number.isNaN(Date.parse(`${to}T00:00:00Z`))) throw userError('Choose the dates.')
  if (to < from) throw userError('The end date is before the start date.')
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (days > HISTORY_MAX_DAYS) throw userError(`Choose ${HISTORY_MAX_DAYS} days or fewer.`)
  return days
}

const norm = (v: string | null | undefined) => String(v ?? '').trim().toLowerCase()
const has = (hay: (string | null | undefined)[], q: string) => !q || hay.some(h => norm(h).includes(q))

export async function posHistory(kind: HistoryKind, f: HistoryFilter) {
  if (!HISTORY_KINDS.includes(kind)) throw userError('Unknown list.')
  historyRange(f.from, f.to)
  const timezone = await getStoreTimezone()
  const since = zonedMidnight(f.from, timezone), until = zonedMidnight(addCalendarDays(f.to, 1), timezone)
  // Void history (docs/pos-staff-voids-2026-12.md): items taken out of a sale before it was paid.
  if (kind === 'voids') {
    const v = await voidsBetween(since, until, { take: 5000 })
    const q = norm(f.q)
    const options = { cashiers: [...new Set(v.rows.map(r => r.cashier))].sort(), registers: [...new Set(v.rows.map(r => r.register).filter(Boolean) as string[])].sort() }
    const rows = v.rows.filter(r => (!f.cashier || r.cashier === f.cashier) && (!f.register || r.register === f.register) && (!f.kind || r.kind === f.kind) && has([r.name, r.sku], q))
    const byCashier: Record<string, { count: number; items: number; value: number }> = {}
    for (const r of rows) { const c = (byCashier[r.cashier] ??= { count: 0, items: 0, value: 0 }); c.count++; c.items += r.quantity; c.value += r.value }
    return { kind, from: f.from, to: f.to, timezone, options, rows, totals: { count: rows.length, items: rows.reduce((n, r) => n + r.quantity, 0), value: rows.reduce((n, r) => n + r.value, 0), byCashier } }
  }
  const a = await loadActivity({ since, until }, 'admin')
  const q = norm(f.q), cashier = f.cashier || '', register = f.register || '', method = f.method || ''
  const who = (c: string | null) => !cashier || c === cashier
  const where = (r: string | null) => !register || r === register
  // The choices for the filters: everyone and every register that appears in these dates.
  const options = {
    cashiers: [...new Set([...a.sales.map(s => s.cashier), ...a.returns.map(r => r.cashier), ...a.movements.map(m => m.cashier)].filter(Boolean) as string[])].sort(),
    registers: [...new Set([...a.sales.map(s => s.register), ...a.returns.map(r => r.register), ...a.movements.map(m => m.register)].filter(Boolean) as string[])].sort(),
  }
  const base = { kind, from: f.from, to: f.to, timezone, options }

  if (kind === 'invoices') {
    const rows = a.sales.filter(s => who(s.cashier) && where(s.register) && (!method || s.tenders.some(t => t.method === method))
      && has([s.number, `#${s.number}`, s.customer?.name, s.customer?.email, s.customer?.phone, ...s.items.map(i => i.name), ...s.items.map(i => i.sku)], q))
    return { ...base, rows: rows.reverse(), totals: activityTotals(rows, []) }
  }
  if (kind === 'returns') {
    const rows = a.returns.filter(r => who(r.cashier) && where(r.register) && (!method || r.refund.some(p => p.method === method))
      && has([r.orderNumber, `#${r.orderNumber}`, r.reason, ...r.items.map(i => i.name)], q))
    return { ...base, rows: rows.reverse(), totals: activityTotals([], rows) }
  }
  if (kind === 'payments') {
    // One row per payment taken and per refund given; change is already netted out of cash payments.
    const all = [
      ...a.sales.flatMap(s => s.tenders.map((t, n) => ({ id: `${s.id}-${n}`, at: s.at, type: (t.method === 'ON_ACCOUNT' ? 'On account' : 'Payment') as 'Payment' | 'On account' | 'Refund' | 'Account payment', sale: s.number as string | null, cashier: s.cashier, register: s.register, customer: s.customer?.name || s.customer?.email || null, method: t.method, amount: t.amount, lbp: t.lbp }))),
      ...a.accountPayments.map(x => ({ id: x.id, at: x.at, type: 'Account payment' as const, sale: null as string | null, cashier: x.cashier, register: x.register, customer: x.customer?.name ?? null, method: x.method, amount: x.amount, lbp: x.lbp })),
      ...a.returns.flatMap(r => r.refund.map((p, n) => ({ id: `${r.id}-${n}`, at: r.at, type: 'Refund' as const, sale: r.orderNumber as string | null, cashier: r.cashier, register: r.register, customer: null, method: p.method, amount: -p.amount, lbp: p.lbp === null ? null : -p.lbp }))),
    ]
    const rows = all.filter(p => who(p.cashier) && where(p.register) && (!method || p.method === method) && has([p.sale, `#${p.sale}`, p.customer], q)).sort((x, y) => y.at.localeCompare(x.at))
    const byMethod: Record<string, { taken: number; refunded: number; net: number; lbp: number; count: number }> = {}
    for (const p of rows) {
      const m = (byMethod[p.method] ??= { taken: 0, refunded: 0, net: 0, lbp: 0, count: 0 })
      if (p.amount >= 0) m.taken += p.amount; else m.refunded -= p.amount
      m.net += p.amount; m.lbp += p.lbp ?? 0; m.count++
    }
    // Money only: a sale put on account, or a refund put back on one, is not money taken or given (it shows in its own
    // line of the method table).
    const cash = rows.filter(p => p.method !== 'ON_ACCOUNT')
    return { ...base, rows, totals: { count: rows.length, taken: cash.filter(p => p.amount > 0).reduce((n, p) => n + p.amount, 0), refunded: -cash.filter(p => p.amount < 0).reduce((n, p) => n + p.amount, 0), net: cash.reduce((n, p) => n + p.amount, 0), onAccount: rows.filter(p => p.method === 'ON_ACCOUNT').reduce((n, p) => n + p.amount, 0), byMethod } }
  }

  // Manager activity: everything a manager approved or did, plus rate changes and POS setup changes.
  const [shifts, rates, audits, moves] = await Promise.all([
    db.posShift.findMany({ where: { closedAt: { gte: since, lt: until }, OR: [{ closeApprovedById: { not: null } }, { closedById: { not: null } }] }, include: { register: { select: { name: true } } } }),
    db.posExchangeRate.findMany({ where: { effectiveAt: { gte: since, lt: until } }, orderBy: { effectiveAt: 'asc' } }),
    db.auditLog.findMany({ where: { createdAt: { gte: since, lt: until }, action: { in: ['pos.pin_set', 'pos.register_created', 'pos.register_updated', 'pos.offline_sale'] } }, orderBy: { createdAt: 'asc' }, take: 2000, select: { createdAt: true, action: true, actorId: true, metadataJson: true } }),
    registerMoves({ since, until }),
  ])
  const ids = [...new Set([...shifts.flatMap(s => [s.cashierId, s.closedById, s.closeApprovedById]), ...rates.map(r => r.setById), ...audits.map(x => x.actorId)].filter(Boolean) as string[])]
  const names = new Map((ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []).map(u => [u.id, u.name?.trim() || u.email]))
  const name = (id: string | null) => (id ? names.get(id) : null) ?? null
  const shiftRows = shifts.filter(s => s.closedById !== s.cashierId || s.closeApprovedById).map(s => ({
    closedAt: s.closedAt!.toISOString(), cashier: name(s.cashierId) ?? 'Unknown', register: s.register.name,
    closedBy: s.closedById && s.closedById !== s.cashierId ? name(s.closedById) : null, closeApprovedBy: name(s.closeApprovedById), note: s.closeNote,
    difference: s.countedUsd !== null && s.expectedUsd !== null ? { cents: differenceCents((s.countedUsd ?? 0) - (s.expectedUsd ?? 0), (s.countedLbp ?? 0) - (s.expectedLbp ?? 0), s.closeRate) } : null,
  }))
  const meta = (m: unknown) => { try { return typeof m === 'string' ? JSON.parse(m) : (m ?? {}) } catch { return {} } }
  type Entry = { at: string; kind: ApprovalKind | 'rate' | 'setup' | 'offline'; what: string; amount: number | null; cashier: string | null; approvedBy: string | null }
  const entries: Entry[] = [
    ...approvalsOf(a, shiftRows, moves),
    ...rates.map(r => ({ at: r.effectiveAt.toISOString(), kind: 'rate' as const, what: `Exchange rate set to ${r.lbpPerUsd.toLocaleString('en-US')} LBP/$${r.note ? ` (${r.note})` : ''}`, amount: null, cashier: null, approvedBy: name(r.setById) })),
    // Sales made while the internet was down that arrived with something to check (lib/pos-offline.ts).
    ...audits.filter(x => x.action === 'pos.offline_sale').map(x => ({ m: meta(x.metadataJson), x })).filter(({ m }) => Array.isArray(m.flags) && m.flags.length).map(({ m, x }) => ({ at: x.createdAt.toISOString(), kind: 'offline' as const, what: `Sale #${m.orderNumber} made offline. ${m.flags.join(' ')}`, amount: typeof m.total === 'number' ? m.total : null, cashier: name(x.actorId), approvedBy: null })),
    ...audits.filter(x => x.action !== 'pos.offline_sale').map(x => { const m = meta(x.metadataJson); return { at: x.createdAt.toISOString(), kind: 'setup' as const, what: x.action === 'pos.pin_set' ? 'Set or changed their manager PIN' : x.action === 'pos.register_created' ? `Added register ${m.name ?? ''}`.trim() : `Changed register ${m.name ?? m.status ?? ''}`.trim(), amount: null, cashier: null, approvedBy: name(x.actorId) } }),
  ]
  const manager = cashier // the same filter box picks the manager here
  const rows = entries.filter(e => (!manager || e.approvedBy === manager || e.cashier === manager) && (!f.kind || e.kind === f.kind) && has([e.what, e.cashier, e.approvedBy], q)).sort((x, y) => y.at.localeCompare(x.at))
  const managers = [...new Set(entries.map(e => e.approvedBy).filter(Boolean) as string[])].sort()
  const byKind: Record<string, number> = {}
  for (const e of rows) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1
  return { ...base, options: { ...options, cashiers: [...new Set([...options.cashiers, ...managers])].sort() }, rows, totals: { count: rows.length, byKind } }
}

export type PosHistory = Awaited<ReturnType<typeof posHistory>>
