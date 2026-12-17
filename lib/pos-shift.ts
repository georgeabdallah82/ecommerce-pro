import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { MAX_LBP, centsToLbp, lbpToCents } from '@/lib/pos-math'
import { currentRate } from '@/lib/pos-fx'
import { mayUseRegister } from '@/lib/pos-staff'

// Registers and shifts at the POS (docs/pos-registers-2026-12.md). A cashier opens a register with a counted float in
// dollars and pounds, sells, puts cash in or takes it out (a manager approves money going out), may suspend the
// register while away, and closes it with a counted drawer: what the drawer should hold, in each currency, is worked
// out from the float, the sales and the movements; the difference is recorded. A closed register takes no sale.
// Money: USD in cents, LBP in whole pounds. Currencies are never added together without the rate used.

export const CLOSE_TOLERANCE_KEY = 'pos.close.toleranceCents'
export const DEFAULT_CLOSE_TOLERANCE = 100
export function parseTolerance(raw: unknown): number {
  const n = Math.round(Number(raw))
  return raw === undefined || raw === null || raw === '' || !Number.isFinite(n) || n < 0 ? DEFAULT_CLOSE_TOLERANCE : Math.min(1_000_000, n)
}
export async function getCloseTolerance() {
  const row = await db.setting.findUnique({ where: { key: CLOSE_TOLERANCE_KEY } }).catch(() => null)
  return parseTolerance(row?.value)
}

export const MOVEMENT_TYPES = {
  CASH_IN: { label: 'Cash in', sign: 1 },
  CASH_OUT: { label: 'Cash out', sign: -1 },
  PETTY_CASH: { label: 'Petty cash (expense)', sign: -1 },
  DEPOSIT: { label: 'Deposit to the bank', sign: -1 },
  WITHDRAWAL: { label: 'Withdrawal (owner)', sign: -1 },
  ADJUSTMENT: { label: 'Adjustment', sign: 0 },
} as const
export type MovementType = keyof typeof MOVEMENT_TYPES

export function validAmount(currency: unknown, raw: unknown, { allowZero = true } = {}): number {
  const n = Math.round(Number(raw))
  const max = currency === 'LBP' ? MAX_LBP : 100_000_000
  if (!Number.isSafeInteger(n) || n < 0 || n > max || (!allowZero && n === 0)) throw userError(currency === 'LBP' ? 'Enter an amount in pounds.' : 'Enter an amount in dollars.')
  return n
}

// ---- Opening ----
export async function openShift(cashierId: string, input: { registerId: unknown; terminalId: string; openingUsd: unknown; openingLbp: unknown }) {
  const registerId = String(input.registerId ?? '')
  const register = registerId ? await db.posRegister.findUnique({ where: { id: registerId } }) : null
  if (!register || register.status !== 'ACTIVE') throw userError('Choose a register.')
  if (!(await mayUseRegister(cashierId, registerId))) throw userError('You are not set up to use this register. Ask a manager (Admin › POS › Employees).', 403)
  const openingUsd = validAmount('USD', input.openingUsd), openingLbp = validAmount('LBP', input.openingLbp)
  const rate = await currentRate()
  try {
    return await db.posShift.create({ data: { registerId, cashierId, terminalId: input.terminalId, status: 'OPEN', registerOpenKey: registerId, cashierOpenKey: cashierId, openingUsd, openingLbp, openRate: rate?.lbpPerUsd ?? null }, include: { register: true } })
  } catch (error: any) {
    if (error?.code === 'P2002') {
      // Which rule clashed: the cashier's own open shift, or the register's.
      const mine = await db.posShift.findUnique({ where: { cashierOpenKey: cashierId }, select: { id: true } })
      throw userError(mine ? 'You already have a register open. Close it first.' : `${register.name} is already open. Choose another register.`, 409)
    }
    throw error
  }
}

// The cashier's shift that is not closed, if any.
export async function activeShift(cashierId: string) {
  return db.posShift.findUnique({ where: { cashierOpenKey: cashierId }, include: { register: { select: { id: true, name: true } } } })
}

// ---- Moving to another POS (docs/pos-move-register-2026-12.md) ----
// The cashier's open register continues on this POS (a broken PC, a change of till at the counter), only with a
// manager's approval. Same shift, float, sales and drawer; the old POS can no longer sell into it from that moment
// (every sale and movement checks the POS). Recorded in the same transaction, so a move is never lost.
export async function moveShift(cashierId: string, terminalId: string, approvedById: string) {
  return db.$transaction(async tx => {
    const shift = await tx.posShift.findUnique({ where: { cashierOpenKey: cashierId }, include: { register: { select: { id: true, name: true } } } })
    if (!shift) throw userError('You have no register open.', 409, 'NO_SHIFT')
    if (shift.terminalId === terminalId) throw userError('Your register is already on this POS.', 409)
    const moved = await tx.posShift.updateMany({ where: { id: shift.id, cashierId, terminalId: shift.terminalId, status: { in: ['OPEN', 'SUSPENDED'] } }, data: { terminalId, lastActivityAt: new Date() } })
    if (moved.count !== 1) throw userError('Your register changed in the meantime. Reload the POS.', 409)
    await tx.auditLog.create({ data: { actorId: cashierId, action: 'pos.shift_moved', entity: 'PosShift', entityId: shift.id, metadataJson: JSON.stringify({ register: shift.register.name, from: shift.terminalId, to: terminalId, approvedById }) } })
    return { ...shift, terminalId }
  }, { requireTransaction: true } as any)
}

// The shift a sale or movement goes to: the cashier's own open shift on this POS. Inside a transaction, the row is
// touched with a conditional update, which locks it until the transaction ends: a close that starts at the same moment
// waits, and then counts this sale.
export async function lockOpenShift(tx: any, cashierId: string, terminalId: string) {
  const shift = await tx.posShift.findUnique({ where: { cashierOpenKey: cashierId } })
  if (!shift) throw userError('Open a register before selling.', 409, 'NO_SHIFT')
  if (shift.terminalId !== terminalId) throw userError('Your register is open on another POS. Use that till, or close the register there.', 409, 'OTHER_TILL')
  const touched = await tx.posShift.updateMany({ where: { id: shift.id, status: 'OPEN', cashierId, terminalId }, data: { lastActivityAt: new Date() } })
  if (touched.count !== 1) throw userError(shift.status === 'SUSPENDED' ? 'The register is suspended. Resume it to sell.' : 'The register is closed.', 409, 'SHIFT_NOT_OPEN')
  return shift
}

export async function setSuspended(cashierId: string, terminalId: string, suspended: boolean) {
  const shift = await activeShift(cashierId)
  if (!shift || shift.terminalId !== terminalId) throw userError('No register is open on this POS.', 409)
  const res = await db.posShift.updateMany({ where: { id: shift.id, status: suspended ? 'OPEN' : 'SUSPENDED' }, data: { status: suspended ? 'SUSPENDED' : 'OPEN', lastActivityAt: new Date() } })
  if (res.count !== 1) throw userError(suspended ? 'The register is not open.' : 'The register is not suspended.', 409)
  return { ...shift, status: suspended ? 'SUSPENDED' : 'OPEN' }
}

// ---- Cash movements ----
export async function addMovement(cashierId: string, terminalId: string, input: { type: unknown; currency: unknown; amount: unknown; direction?: unknown; reason: unknown }, approvedById: string | null) {
  const type = String(input.type) as MovementType
  if (!(type in MOVEMENT_TYPES)) throw userError('Choose what kind of cash movement this is.')
  const currency = input.currency === 'LBP' ? 'LBP' : input.currency === 'USD' ? 'USD' : null
  if (!currency) throw userError('Choose dollars or pounds.')
  const amount = validAmount(currency, input.amount, { allowZero: false })
  const sign = MOVEMENT_TYPES[type].sign || (input.direction === 'out' ? -1 : input.direction === 'in' ? 1 : 0)
  if (!sign) throw userError('Say whether the adjustment puts cash in or takes it out.')
  const reason = String(input.reason ?? '').trim().slice(0, 300)
  if (reason.length < 3) throw userError('Write the reason.')
  return db.$transaction(async (tx: any) => {
    const shift = await lockOpenShift(tx, cashierId, terminalId)
    if (sign < 0) {
      // Never more out of the drawer than it should hold in that currency.
      const summary = await summarize(tx, shift)
      const holds = currency === 'USD' ? summary.expectedUsd : summary.expectedLbp
      if (amount > holds) throw userError(`The drawer should only hold ${currency === 'USD' ? `$${(holds / 100).toFixed(2)}` : `${holds.toLocaleString('en-US')} LBP`}.`, 409)
    }
    return tx.posCashMovement.create({ data: { shiftId: shift.id, type, currency, amount: sign * amount, reason, cashierId, approvedById } })
  }, { requireTransaction: true } as any)
}

// ---- What the drawer should hold, and the shift report ----
type ShiftRow = { id: string; openingUsd: number; openingLbp: number }
export async function summarize(client: any, shift: ShiftRow) {
  const [orders, movements, returns, accountPays] = await Promise.all([
    client.order.findMany({ where: { posShiftId: shift.id }, select: { id: true, grandTotal: true, discountTotal: true, tendersJson: true, status: true } }),
    client.posCashMovement.findMany({ where: { shiftId: shift.id }, orderBy: { createdAt: 'asc' } }),
    client.returnRequest.findMany({ where: { posShiftId: shift.id }, select: { refundAmount: true, refundJson: true } }),
    // Money customers paid toward their account at this register (docs/pos-on-account-2026-12.md): cash goes in the drawer.
    client.customerAccountEntry.findMany({ where: { shiftId: shift.id, type: 'PAYMENT' }, select: { amount: true, method: true, lbp: true } }),
  ])
  const accountPayments: Record<string, number> = {}
  let accountUsdIn = 0, accountLbpIn = 0
  for (const p of accountPays) {
    accountPayments[p.method] = (accountPayments[p.method] ?? 0) - p.amount
    if (p.method === 'CASH') accountUsdIn -= p.amount
    if (p.method === 'CASH_LBP') accountLbpIn += p.lbp ?? 0
  }
  const byMethod: Record<string, number> = { CASH: 0, CASH_LBP: 0, CARD: 0, BANK_TRANSFER: 0 }
  // Returns at this register (lib/pos-returns.ts): what went back, how, and the cash that left the drawer for it.
  const refundsByMethod: Record<string, number> = {}
  let refunds = 0, refundCount = 0, refundUsdOut = 0, refundLbpOut = 0
  for (const r of returns) {
    refundCount++; refunds += r.refundAmount
    const j = r.refundJson ? JSON.parse(r.refundJson) : null
    for (const p of j?.parts ?? []) refundsByMethod[p.method] = (refundsByMethod[p.method] ?? 0) + p.amount
    refundUsdOut += j?.drawer?.usdOut ?? 0; refundLbpOut += j?.drawer?.lbpOut ?? 0
  }
  let usdNet = 0, lbpNet = 0, lbpReceived = 0, sales = 0, discounts = 0, count = 0
  for (const o of orders) {
    count++; sales += o.grandTotal; discounts += o.discountTotal
    const t = o.tendersJson ? JSON.parse(o.tendersJson) : null
    for (const tender of t?.tenders ?? []) byMethod[tender.method] = (byMethod[tender.method] ?? 0) + tender.amount
    // Sales from before registers had no drawer record: their cash was dollars, net of change.
    const d = t?.drawer ?? { usdIn: t?.cashReceived ?? 0, usdOut: t?.change ?? 0, lbpIn: 0, lbpOut: 0 }
    usdNet += d.usdIn - d.usdOut; lbpNet += d.lbpIn - d.lbpOut; lbpReceived += d.lbpIn
  }
  const moves = { usd: 0, lbp: 0, usdIn: 0, usdOut: 0, lbpIn: 0, lbpOut: 0 }
  for (const m of movements) {
    if (m.currency === 'USD') { moves.usd += m.amount; if (m.amount > 0) moves.usdIn += m.amount; else moves.usdOut -= m.amount }
    else { moves.lbp += m.amount; if (m.amount > 0) moves.lbpIn += m.amount; else moves.lbpOut -= m.amount }
  }
  return {
    count, sales, discounts, refunds, refundCount, refundsByMethod, refundCash: { usd: refundUsdOut, lbp: refundLbpOut }, byMethod, cashUsdNet: usdNet, cashLbpNet: lbpNet, lbpReceived, movements: moves, movementList: movements,
    accountPayments, accountCash: { usd: accountUsdIn, lbp: accountLbpIn },
    expectedUsd: shift.openingUsd + usdNet + moves.usd - refundUsdOut + accountUsdIn,
    expectedLbp: shift.openingLbp + lbpNet + moves.lbp - refundLbpOut + accountLbpIn,
  }
}

// A difference, in cents: dollars as they are, pounds at the given rate (the rate is recorded with the close).
export function differenceCents(diffUsd: number, diffLbp: number, rate: number | null) {
  return diffUsd + (rate && diffLbp ? (diffLbp < 0 ? -lbpToCents(-diffLbp, rate) : lbpToCents(diffLbp, rate)) : 0)
}

// ---- Closing (counted blind: the cashier counts first, then sees what was expected) ----
export async function closeShift(cashierId: string, terminalId: string, input: { countedUsd: unknown; countedLbp: unknown; note?: unknown }, approve: (diffCents: number) => Promise<string | null>) {
  const shift = await activeShift(cashierId)
  if (!shift || shift.terminalId !== terminalId) throw userError('No register is open on this POS.', 409)
  const countedUsd = validAmount('USD', input.countedUsd), countedLbp = validAmount('LBP', input.countedLbp)
  const rate = (await currentRate())?.lbpPerUsd ?? null
  const before = await summarize(db, shift)
  const diffCents = differenceCents(countedUsd - before.expectedUsd, countedLbp - before.expectedLbp, rate)
  const approvedById = await approve(diffCents)
  return db.$transaction(async (tx: any) => {
    // Closing first locks the shift: no sale can join it after this, and one in progress is waited for.
    const closed = await tx.posShift.updateMany({ where: { id: shift.id, status: { in: ['OPEN', 'SUSPENDED'] }, cashierId }, data: { status: 'CLOSED', registerOpenKey: null, cashierOpenKey: null, closedAt: new Date(), closedById: cashierId } })
    if (closed.count !== 1) throw userError('This register was already closed.', 409)
    const after = await summarize(tx, shift)
    if (after.expectedUsd !== before.expectedUsd || after.expectedLbp !== before.expectedLbp) throw userError('A sale was recorded while you were counting. Count the drawer again.', 409, 'COUNT_AGAIN')
    return tx.posShift.update({ where: { id: shift.id }, data: { expectedUsd: after.expectedUsd, expectedLbp: after.expectedLbp, countedUsd, countedLbp, closeRate: rate, closeNote: String(input.note ?? '').trim().slice(0, 500) || null, closeApprovedById: approvedById } })
  }, { requireTransaction: true } as any)
}

// ---- A manager ends a shift for a cashier who left without ending it (docs/pos-manager-close-2026-12.md) ----
// The manager counts the drawer and says why. The same rules as the cashier's own close: the shift is locked first,
// so no sale can join it after this (one in progress is refused), and the count is refused if a sale landed while the
// manager was counting. The manager is recorded as the one who closed it, and approves any difference above the
// tolerance themself.
export async function managerCloseShift(managerId: string, shiftId: string, input: { countedUsd: unknown; countedLbp: unknown; note?: unknown }) {
  const note = String(input.note ?? '').trim().slice(0, 500)
  if (note.length < 3) throw userError('Say why you are ending this shift, e.g. "Cashier left at 4 pm".')
  const shift = await db.posShift.findUnique({ where: { id: String(shiftId || '') } })
  if (!shift) throw userError('Shift not found.', 404)
  if (shift.status === 'CLOSED') throw userError('This shift is already closed.', 409)
  const countedUsd = validAmount('USD', input.countedUsd), countedLbp = validAmount('LBP', input.countedLbp)
  const [rate, tolerance] = await Promise.all([currentRate(), getCloseTolerance()])
  const before = await summarize(db, shift)
  const diffCents = differenceCents(countedUsd - before.expectedUsd, countedLbp - before.expectedLbp, rate?.lbpPerUsd ?? null)
  return db.$transaction(async (tx: any) => {
    const closed = await tx.posShift.updateMany({ where: { id: shift.id, status: { in: ['OPEN', 'SUSPENDED'] } }, data: { status: 'CLOSED', registerOpenKey: null, cashierOpenKey: null, closedAt: new Date(), closedById: managerId } })
    if (closed.count !== 1) throw userError('This shift was closed a moment ago.', 409)
    const after = await summarize(tx, shift)
    if (after.expectedUsd !== before.expectedUsd || after.expectedLbp !== before.expectedLbp) throw userError('A sale was recorded while you were counting. Count the drawer again.', 409, 'COUNT_AGAIN')
    return tx.posShift.update({ where: { id: shift.id }, data: { expectedUsd: after.expectedUsd, expectedLbp: after.expectedLbp, countedUsd, countedLbp, closeRate: rate?.lbpPerUsd ?? null, closeNote: note, closeApprovedById: Math.abs(diffCents) > tolerance ? managerId : null } })
  }, { requireTransaction: true } as any)
}

export async function shiftReport(shiftId: string) {
  const shift = await db.posShift.findUnique({ where: { id: shiftId }, include: { register: { select: { name: true } } } })
  if (!shift) return null
  const summary = await summarize(db, shift)
  const ids = [shift.cashierId, shift.closedById, shift.closeApprovedById, ...summary.movementList.flatMap((m: any) => [m.cashierId, m.approvedById])].filter(Boolean) as string[]
  const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, email: true } })).map(u => [u.id, u.name?.trim() || u.email]))
  const closed = shift.status === 'CLOSED'
  const diffUsd = closed ? (shift.countedUsd ?? 0) - (shift.expectedUsd ?? 0) : null
  const diffLbp = closed ? (shift.countedLbp ?? 0) - (shift.expectedLbp ?? 0) : null
  return {
    shift: { id: shift.id, status: shift.status, register: shift.register.name, cashier: people.get(shift.cashierId) ?? 'Unknown', openedAt: shift.openedAt, closedAt: shift.closedAt, openRate: shift.openRate, closeRate: shift.closeRate, note: shift.closeNote, closedBy: shift.closedById ? people.get(shift.closedById) ?? null : null, approvedBy: shift.closeApprovedById ? people.get(shift.closeApprovedById) ?? null : null },
    opening: { usd: shift.openingUsd, lbp: shift.openingLbp },
    accountPayments: { byMethod: summary.accountPayments, cash: summary.accountCash },
    sales: { count: summary.count, total: summary.sales, discounts: summary.discounts, refunds: summary.refunds, refundCount: summary.refundCount, refundsByMethod: summary.refundsByMethod, refundCash: summary.refundCash, net: summary.sales - summary.refunds, byMethod: summary.byMethod, cashUsdNet: summary.cashUsdNet, cashLbpNet: summary.cashLbpNet, lbpReceived: summary.lbpReceived, average: summary.count ? Math.round(summary.sales / summary.count) : 0 },
    movements: { ...summary.movements, list: summary.movementList.map((m: any) => ({ id: m.id, type: m.type, label: MOVEMENT_TYPES[m.type as MovementType]?.label ?? m.type, currency: m.currency, amount: m.amount, reason: m.reason, by: people.get(m.cashierId) ?? 'Unknown', approvedBy: m.approvedById ? people.get(m.approvedById) ?? null : null, at: m.createdAt })) },
    expected: { usd: closed ? shift.expectedUsd : summary.expectedUsd, lbp: closed ? shift.expectedLbp : summary.expectedLbp },
    counted: closed ? { usd: shift.countedUsd, lbp: shift.countedLbp } : null,
    difference: closed ? { usd: diffUsd, lbp: diffLbp, cents: differenceCents(diffUsd!, diffLbp!, shift.closeRate), rate: shift.closeRate } : null,
  }
}

export { centsToLbp }
