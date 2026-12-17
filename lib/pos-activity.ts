import { db } from '@/lib/prisma'
import { voidsBetween } from '@/lib/pos-voids'
import { userError } from '@/lib/user-error'
import { POS_CHANNEL } from '@/lib/pos-math'
import { MOVEMENT_TYPES, shiftReport } from '@/lib/pos-shift'
import { shortName } from '@/lib/pos-balances'
import { tillReport } from '@/lib/pos-report'
import { getStoreTimezone } from '@/lib/store-timezone'
import { addCalendarDays, zonedDayKey, zonedMidnight } from '@/lib/admin-datetime'

// What happened at the POS, sale by sale (docs/pos-day-report-2026-12.md). Read only, and the same rows for both readers:
// - the cashier's own "My shift" (their shifts only, with no customer details and no expected cash, so the drawer is
//   still counted blind at the end of the shift);
// - the owner's day report in the admin (every register and cashier, with customers, approvals and the drawers).
export const ACTIVITY_CAP = 5000

type Who = Map<string, string>
type Scope = { shiftIds?: string[]; since?: Date; until?: Date }
const parse = (s: string | null) => { try { return s ? JSON.parse(s) : null } catch { return null } }

export async function loadActivity(scope: Scope, view: 'cashier' | 'admin') {
  const when = scope.since && scope.until ? { gte: scope.since, lt: scope.until } : undefined
  const shiftFilter = scope.shiftIds ? { in: scope.shiftIds } : undefined
  if (!when && !shiftFilter) throw userError('Choose a shift or a day.')
  const [orders, returns, movements, accountPays] = await Promise.all([
    db.order.findMany({
      where: { channel: POS_CHANNEL, ...(shiftFilter ? { posShiftId: shiftFilter } : {}), ...(when ? { createdAt: when } : {}) },
      orderBy: { createdAt: 'asc' }, take: ACTIVITY_CAP + 1,
      select: { id: true, orderNumber: true, createdAt: true, status: true, subtotal: true, discountTotal: true, grandTotal: true, cashierId: true, posShiftId: true, userId: true, email: true, lbpRate: true, tendersJson: true, notes: true,
        items: { select: { name: true, sku: true, quantity: true, unitPrice: true, totalPrice: true } } },
    }),
    db.returnRequest.findMany({
      where: { cashierId: { not: null }, ...(shiftFilter ? { posShiftId: shiftFilter } : {}), ...(when ? { createdAt: when } : {}) },
      orderBy: { createdAt: 'asc' }, take: ACTIVITY_CAP + 1,
      select: { id: true, createdAt: true, orderId: true, reason: true, refundAmount: true, refundJson: true, cashierId: true, approvedById: true, posShiftId: true, items: { select: { orderItemId: true, quantity: true, condition: true } } },
    }),
    db.posCashMovement.findMany({
      where: { ...(shiftFilter ? { shiftId: shiftFilter } : {}), ...(when ? { createdAt: when } : {}) },
      orderBy: { createdAt: 'asc' }, take: ACTIVITY_CAP + 1,
    }),
    // Payments toward customers' accounts (docs/pos-on-account-2026-12.md): at a register, or recorded in the admin.
    db.customerAccountEntry.findMany({
      where: { type: 'PAYMENT', ...(shiftFilter ? { shiftId: shiftFilter } : {}), ...(when ? { createdAt: when } : {}) },
      orderBy: { createdAt: 'asc' }, take: ACTIVITY_CAP + 1,
    }),
  ])
  // A list that cannot hold every row is refused, not cut short: its totals would be wrong.
  if (orders.length > ACTIVITY_CAP || returns.length > ACTIVITY_CAP || movements.length > ACTIVITY_CAP || accountPays.length > ACTIVITY_CAP) throw userError('There is too much activity to list here. Choose a shorter period.')

  const soldIds = [...new Set(returns.flatMap(r => r.items.map(i => i.orderItemId)))]
  const returnOrderIds = [...new Set(returns.map(r => r.orderId))]
  const shiftIds = [...new Set([...orders.map(o => o.posShiftId), ...returns.map(r => r.posShiftId), ...movements.map(m => m.shiftId), ...accountPays.map(a => a.shiftId)].filter(Boolean) as string[])]
  const [soldItems, returnOrders, shifts] = await Promise.all([
    soldIds.length ? db.orderItem.findMany({ where: { id: { in: soldIds } }, select: { id: true, name: true } }) : [],
    returnOrderIds.length ? db.order.findMany({ where: { id: { in: returnOrderIds } }, select: { id: true, orderNumber: true } }) : [],
    shiftIds.length ? db.posShift.findMany({ where: { id: { in: shiftIds } }, select: { id: true, register: { select: { name: true } } } }) : [],
  ])
  const tenders = orders.map(o => parse(o.tendersJson))
  const peopleIds = new Set<string>()
  for (const o of orders) if (o.cashierId) peopleIds.add(o.cashierId)
  for (const t of tenders) { if (t?.discountApprovedById) peopleIds.add(t.discountApprovedById); if (t?.overrideApprovedById) peopleIds.add(t.overrideApprovedById) }
  for (const r of returns) { if (r.cashierId) peopleIds.add(r.cashierId); if (r.approvedById) peopleIds.add(r.approvedById) }
  for (const m of movements) { peopleIds.add(m.cashierId); if (m.approvedById) peopleIds.add(m.approvedById) }
  for (const a of accountPays) if (a.actorId) peopleIds.add(a.actorId)
  const customerIds = [...new Set([...orders.map(o => o.userId), ...accountPays.map(a => a.userId)].filter(Boolean) as string[])]
  const [people, customers] = await Promise.all([
    peopleIds.size ? db.user.findMany({ where: { id: { in: [...peopleIds] } }, select: { id: true, name: true, email: true } }) : [],
    customerIds.length ? db.user.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true, email: true, phone: true } }) : [],
  ])
  const who: Who = new Map(people.map(u => [u.id, u.name?.trim() || u.email]))
  const name = (id: string | null | undefined) => (id ? who.get(id) : null) ?? null
  const register = new Map(shifts.map(s => [s.id, s.register.name]))
  const itemName = new Map(soldItems.map(i => [i.id, i.name]))
  const orderNumber = new Map(returnOrders.map(o => [o.id, o.orderNumber]))
  const customerOf = new Map(customers.map(c => [c.id, c]))

  const sales = orders.map((o, i) => {
    const t = tenders[i] ?? {}
    const c = o.userId ? customerOf.get(o.userId) : null
    return {
      id: o.id, number: o.orderNumber, at: o.createdAt.toISOString(), status: o.status,
      cashier: name(o.cashierId), register: (o.posShiftId && register.get(o.posShiftId)) || null, shiftId: o.posShiftId,
      items: o.items.map(x => ({ name: x.name, sku: x.sku, quantity: x.quantity, unitPrice: x.unitPrice, total: x.totalPrice })),
      units: o.items.reduce((s, x) => s + x.quantity, 0),
      subtotal: o.subtotal, discount: o.discountTotal, total: o.grandTotal,
      tenders: ((t.tenders ?? []) as any[]).map((x: any): Money => ({ method: String(x.method), amount: Number(x.amount) || 0, lbp: x.lbp ?? null })),
      change: t.changeCurrency === 'LBP' ? { lbp: t.changeLbp ?? 0, usd: null } : { usd: t.change ?? 0, lbp: null },
      rate: o.lbpRate,
      discountApprovedBy: name(t.discountApprovedById),
      overrides: ((t.overrides ?? []) as any[]).map((x: any): { name: string; from: number; to: number; quantity: number; reason: string } => ({ name: String(x.name), from: Number(x.from) || 0, to: Number(x.to) || 0, quantity: Number(x.quantity) || 0, reason: String(x.reason ?? '') })),
      overrideApprovedBy: name(t.overrideApprovedById),
      exchangeFrom: t.exchange?.fromOrderNumber ?? null,
      // The cashier sees that the sale went to a customer's account, never who; the owner sees the customer.
      customer: c ? (view === 'admin' ? { name: c.name?.trim() || null, email: c.email, phone: c.phone } : { name: shortName(c.name), email: null, phone: null }) : null,
    }
  })
  const returnRows = returns.map(r => {
    const j = parse(r.refundJson)
    return {
      id: r.id, at: r.createdAt.toISOString(), orderNumber: orderNumber.get(r.orderId) ?? null, reason: r.reason, amount: r.refundAmount,
      cashier: name(r.cashierId), approvedBy: name(r.approvedById), register: (r.posShiftId && register.get(r.posShiftId)) || null, shiftId: r.posShiftId,
      items: r.items.map(x => ({ name: itemName.get(x.orderItemId) ?? 'Item', quantity: x.quantity, condition: String(x.condition ?? 'SELLABLE') })),
      refund: ((j?.parts ?? []) as any[]).map((p: any): Money => ({ method: String(p.method), amount: Number(p.amount) || 0, lbp: p.lbp ?? null })),
      exchangeOrderNumber: j?.exchangeOrderNumber ?? null,
    }
  })
  const movementRows = movements.map(m => ({
    id: m.id, at: m.createdAt.toISOString(), type: m.type, label: MOVEMENT_TYPES[m.type as keyof typeof MOVEMENT_TYPES]?.label ?? m.type,
    currency: m.currency, amount: m.amount, reason: m.reason, cashier: name(m.cashierId), approvedBy: name(m.approvedById), register: register.get(m.shiftId) ?? null, shiftId: m.shiftId,
  }))

  const accountPayments = accountPays.map(a => {
    const c = customerOf.get(a.userId)
    return {
      id: a.id, at: a.createdAt.toISOString(), method: String(a.method), amount: -a.amount, lbp: a.lbp, note: a.note,
      cashier: name(a.actorId), register: (a.shiftId && register.get(a.shiftId)) || null, shiftId: a.shiftId,
      // The cashier sees a short name; the owner sees the customer and can open their account.
      customer: c ? (view === 'admin' ? { id: c.id, name: c.name?.trim() || c.email } : { id: null, name: shortName(c.name) }) : null,
    }
  })
  const totals = activityTotals(sales, returnRows)
  const accountReceived: Record<string, number> = {}
  for (const a of accountPayments) accountReceived[a.method] = (accountReceived[a.method] ?? 0) + a.amount
  return { sales, returns: returnRows, movements: movementRows, accountPayments, totals: { ...totals, accountReceived, accountReceivedTotal: accountPayments.reduce((n, a) => n + a.amount, 0) } }
}

type Money = { method: string; amount: number; lbp: number | null }
type SaleLike = { total: number; discount: number; units: number; tenders: Money[] }
type ReturnLike = { amount: number; refund: Money[]; items: { quantity: number; condition: string }[] }

// Totals worked out from the same rows that are listed, so a list and its totals can never disagree.
export function activityTotals(sales: SaleLike[], returns: ReturnLike[]) {
  const byMethod: Record<string, number> = {}, refundsByMethod: Record<string, number> = {}
  let gross = 0, discounts = 0, units = 0, lbpTaken = 0
  for (const s of sales) {
    gross += s.total; discounts += s.discount; units += s.units
    for (const t of s.tenders) { byMethod[t.method] = (byMethod[t.method] ?? 0) + t.amount; if (t.method === 'CASH_LBP') lbpTaken += t.lbp ?? 0 }
  }
  let refunds = 0, unitsReturned = 0, damaged = 0
  for (const r of returns) {
    refunds += r.amount
    for (const p of r.refund) refundsByMethod[p.method] = (refundsByMethod[p.method] ?? 0) + p.amount
    for (const i of r.items) { unitsReturned += i.quantity; if (i.condition === 'DAMAGED') damaged += i.quantity }
  }
  return {
    sales: sales.length, gross, discounts, refunds, returns: returns.length, net: gross - refunds,
    average: sales.length ? Math.round(gross / sales.length) : 0, units, unitsReturned, damaged, lbpTaken, byMethod, refundsByMethod,
  }
}

// ---- The cashier: their own shift so far, or all their shifts today ----

export async function myActivity(cashierId: string, scope: 'shift' | 'today', currentShiftId: string | null) {
  const timezone = await getStoreTimezone()
  const today = zonedDayKey(new Date(), timezone)
  const since = zonedMidnight(today, timezone), until = zonedMidnight(addCalendarDays(today, 1), timezone)
  const shifts = scope === 'shift'
    ? (currentShiftId ? await db.posShift.findMany({ where: { id: currentShiftId, cashierId }, include: { register: { select: { name: true } } } }) : [])
    : await db.posShift.findMany({ where: { cashierId, openedAt: { lt: until }, OR: [{ closedAt: null }, { closedAt: { gte: since } }] }, orderBy: { openedAt: 'asc' }, include: { register: { select: { name: true } } } })
  const activity = shifts.length ? await loadActivity({ shiftIds: shifts.map(s => s.id) }, 'cashier') : { sales: [], returns: [], movements: [], accountPayments: [], totals: { ...activityTotals([], []), accountReceived: {}, accountReceivedTotal: 0 } }
  return {
    scope, day: today, timezone,
    // No expected or counted cash for an open shift: the drawer is counted blind when the shift ends.
    shifts: shifts.map(s => ({ id: s.id, register: s.register.name, status: s.status, openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null, current: s.id === currentShiftId })),
    ...activity,
  }
}

// ---- The owner: one day at the POS, in full ----

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export async function posDayReport(day: string) {
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw userError('Choose a day.')
  const timezone = await getStoreTimezone()
  const since = zonedMidnight(day, timezone), until = zonedMidnight(addCalendarDays(day, 1), timezone)
  const [summary, activity, shiftRows, rates, voids, moves] = await Promise.all([
    tillReport({ since, until }),
    loadActivity({ since, until }, 'admin'),
    // Every shift that was open at any time that day, also one that started the day before or is still open.
    db.posShift.findMany({ where: { openedAt: { lt: until }, OR: [{ closedAt: null }, { closedAt: { gte: since } }] }, orderBy: { openedAt: 'asc' }, select: { id: true } }),
    db.posExchangeRate.findMany({ where: { effectiveAt: { gte: since, lt: until } }, orderBy: { effectiveAt: 'asc' } }),
    // Items taken out of sales before payment (docs/pos-staff-voids-2026-12.md): totals and who.
    voidsBetween(since, until, { take: 1 }),
    registerMoves({ since, until }),
  ])
  const shiftReports = (await Promise.all(shiftRows.map(s => shiftReport(s.id)))).filter(Boolean) as NonNullable<Awaited<ReturnType<typeof shiftReport>>>[]
  const setters = [...new Set(rates.map(r => r.setById))]
  const people = setters.length ? new Map((await db.user.findMany({ where: { id: { in: setters } }, select: { id: true, name: true, email: true } })).map(u => [u.id, u.name?.trim() || u.email])) : new Map<string, string>()
  const shifts = shiftReports.map(r => ({
    id: r.shift.id, register: r.shift.register, cashier: r.shift.cashier, status: r.shift.status, openedAt: iso(r.shift.openedAt), closedAt: iso(r.shift.closedAt),
    opening: r.opening, sales: r.sales.count, total: r.sales.total, refunds: r.sales.refunds, net: r.sales.net ?? r.sales.total,
    expected: r.expected, counted: r.counted, difference: r.difference, note: r.shift.note ?? null,
    closedBy: r.shift.closedBy ?? null, closeApprovedBy: r.shift.approvedBy ?? null,
  }))
  const rateChanges = rates.map(r => ({ at: r.effectiveAt.toISOString(), lbpPerUsd: r.lbpPerUsd, by: people.get(r.setById) ?? null, note: r.note }))

  // Everything that needed a manager, in one list.
  const approvals = approvalsOf(activity, shifts, moves)

  // The day as it happened, in order.
  const inDay = (t: string | null) => !!t && t >= since.toISOString() && t < until.toISOString()
  const timeline = [
    ...shifts.filter(s => inDay(s.openedAt)).map(s => ({ at: s.openedAt!, kind: 'open', text: `${s.cashier} opened ${s.register}`, amount: null as number | null })),
    ...shifts.filter(s => inDay(s.closedAt)).map(s => ({ at: s.closedAt!, kind: 'close', text: `${s.closedBy && s.closedBy !== s.cashier ? `${s.closedBy} ended ${s.cashier}'s shift on ${s.register} (${s.note ?? 'no reason given'})` : `${s.cashier} closed ${s.register}`}${s.difference ? (s.difference.cents === 0 ? ', drawer exact' : `, drawer ${s.difference.cents > 0 ? 'over' : 'short'}`) : ''}`, amount: s.difference?.cents ?? null })),
    ...activity.sales.map(s => ({ at: s.at, kind: 'sale', text: `Sale #${s.number} by ${s.cashier ?? 'unknown'}${s.register ? ` at ${s.register}` : ''}: ${s.units} item${s.units === 1 ? '' : 's'}`, amount: s.total })),
    ...activity.returns.map(r => ({ at: r.at, kind: 'return', text: `Return on sale #${r.orderNumber ?? '?'} by ${r.cashier ?? 'unknown'}${r.approvedBy ? `, approved by ${r.approvedBy}` : ''}`, amount: -r.amount })),
    ...activity.movements.map(m => ({ at: m.at, kind: 'cash', text: `${m.label} at ${m.register ?? 'register'} by ${m.cashier ?? 'unknown'}: ${m.reason}`, amount: m.currency === 'USD' ? m.amount : null, lbp: m.currency === 'LBP' ? m.amount : null })),
    ...activity.accountPayments.map(a => ({ at: a.at, kind: 'account', text: `Account payment from ${a.customer?.name ?? 'a customer'}${a.cashier ? ` taken by ${a.cashier}` : ''}${a.register ? ` at ${a.register}` : ''}`, amount: a.amount })),
    ...moves.map(m => ({ at: m.at, kind: 'move', text: `${m.cashier} moved ${m.register} to another POS${m.approvedBy ? `, approved by ${m.approvedBy}` : ''}`, amount: null })),
    ...rateChanges.map(r => ({ at: r.at, kind: 'rate', text: `Rate set to ${r.lbpPerUsd.toLocaleString('en-US')} LBP/$${r.by ? ` by ${r.by}` : ''}`, amount: null })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  return { voids: { totals: voids.totals, byCashier: voids.byCashier }, day, timezone, currency: summary.currency, since: since.toISOString(), until: until.toISOString(), summary, totals: activity.totals, shifts, sales: activity.sales, returns: activity.returns, movements: activity.movements, accountPayments: activity.accountPayments, approvals, rateChanges, timeline }
}

const iso = (d: Date | string | null | undefined) => d ? new Date(d).toISOString() : null
export type PosDayReport = Awaited<ReturnType<typeof posDayReport>>

type Activity = Awaited<ReturnType<typeof loadActivity>>
// Everything a manager approved or did for a cashier, in one list: discounts above the limit, price changes, refunds,
// cash out, shifts a manager ended, and drawer differences. Shared by the day report and the manager activity log.
export type ShiftForApprovals = { closedAt: string | null; cashier: string; register: string; closedBy: string | null; closeApprovedBy: string | null; note: string | null; difference: { cents: number } | null }
export type ApprovalKind = 'discount' | 'price' | 'refund' | 'cash' | 'end_shift' | 'drawer' | 'move'

// Registers moved to another POS with a manager's approval (docs/pos-move-register-2026-12.md), with names.
export type RegisterMove = { at: string; cashier: string; register: string; approvedBy: string | null }
export async function registerMoves(range: { since: Date; until: Date }): Promise<RegisterMove[]> {
  const rows = await db.auditLog.findMany({ where: { action: 'pos.shift_moved', createdAt: { gte: range.since, lt: range.until } }, orderBy: { createdAt: 'asc' }, take: 2000, select: { createdAt: true, actorId: true, metadataJson: true } })
  const meta = rows.map(r => { try { return JSON.parse(r.metadataJson || '{}') } catch { return {} } })
  const ids = [...new Set([...rows.map(r => r.actorId), ...meta.map(m => m.approvedById)].filter(Boolean) as string[])]
  const names = new Map((ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []).map(u => [u.id, u.name?.trim() || u.email]))
  return rows.map((r, n) => ({ at: r.createdAt.toISOString(), cashier: (r.actorId && names.get(r.actorId)) || 'Unknown', register: String(meta[n].register ?? 'a register'), approvedBy: (meta[n].approvedById && names.get(meta[n].approvedById)) || null }))
}
export function approvalsOf(activity: Pick<Activity, 'sales' | 'returns' | 'movements'>, shifts: ShiftForApprovals[], moves: RegisterMove[] = []) {
  return [
    ...moves.map(m => ({ kind: 'move' as ApprovalKind, at: m.at, what: `Moved ${m.register} to another POS`, amount: null as number | null, cashier: m.cashier, approvedBy: m.approvedBy })),
    ...activity.sales.filter(s => s.discountApprovedBy).map(s => ({ kind: 'discount' as ApprovalKind, at: s.at, what: `Discount on sale #${s.number}`, amount: s.discount, cashier: s.cashier, approvedBy: s.discountApprovedBy })),
    ...activity.sales.filter(s => s.overrides.length && s.overrideApprovedBy).map(s => ({ kind: 'price' as ApprovalKind, at: s.at, what: `Price change on sale #${s.number}: ${s.overrides.map(o => `${o.name} (${o.reason})`).join('; ')}`, amount: s.overrides.reduce((n, o) => n + (o.from - o.to) * o.quantity, 0), cashier: s.cashier, approvedBy: s.overrideApprovedBy })),
    ...activity.returns.filter(r => r.approvedBy).map(r => ({ kind: 'refund' as ApprovalKind, at: r.at, what: `Refund for sale #${r.orderNumber ?? '?'}`, amount: r.amount, cashier: r.cashier, approvedBy: r.approvedBy })),
    ...activity.movements.filter(m => m.approvedBy).map(m => ({ kind: 'cash' as ApprovalKind, at: m.at, what: `${m.label}: ${m.reason}`, amount: null as number | null, cashier: m.cashier, approvedBy: m.approvedBy })),
    ...shifts.filter(s => s.closedBy && s.closedBy !== s.cashier && s.closedAt).map(s => ({ kind: 'end_shift' as ApprovalKind, at: s.closedAt!, what: `Ended ${s.cashier}'s shift on ${s.register}: ${s.note ?? ''}`, amount: s.difference?.cents ?? null, cashier: s.cashier, approvedBy: s.closedBy })),
    ...shifts.filter(s => s.closeApprovedBy).map(s => ({ kind: 'drawer' as ApprovalKind, at: s.closedAt!, what: `Drawer difference when ${s.register} closed`, amount: s.difference?.cents ?? null, cashier: s.cashier, approvedBy: s.closeApprovedBy })),
  ].sort((a, b) => a.at.localeCompare(b.at))
}
