import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { isUniqueConflict } from '@/lib/error-classify'
import { COMMISSION_KEY, MAX_COMMISSION_BPS, commission, readRates, summarizeHours } from '@/lib/staff-time-math'

// Staff time (docs/erp-approvals-staff-time-2026-12.md): everyone clocks themselves in and out; people with
// staffTime.manage see everyone, correct times (not their own) and set commission rates. Every correction is logged
// with the times before and after, in the same transaction.

const MAX_STINT_MS = 7 * 86_400_000
const when = (value: unknown, label: string) => {
  const t = Date.parse(String(value ?? ''))
  if (!Number.isFinite(t)) throw userError(`${label} is not a valid time.`, 400)
  if (t > Date.now() + 60_000) throw userError(`${label} cannot be in the future.`, 400)
  if (t < Date.UTC(2020, 0, 1)) throw userError(`${label} is too far back.`, 400)
  return new Date(t)
}

export async function openStint(userId: string) {
  return db.timeEntry.findFirst({ where: { userId, clockOut: null } })
}

export async function clockIn(user: { id: string }, note?: unknown) {
  try {
    const entry = await db.timeEntry.create({ data: { userId: user.id, clockIn: new Date(), note: String(note ?? '').trim().slice(0, 200) || null } })
    await db.auditLog.create({ data: { actorId: user.id, action: 'staff_time.clock_in', entity: 'TimeEntry', entityId: entry.id } })
    return entry
  } catch (e) {
    if (isUniqueConflict(e)) throw userError('You are already clocked in.', 409)
    throw e
  }
}

export async function clockOut(user: { id: string }) {
  return db.$transaction(async tx => {
    const open = await tx.timeEntry.findFirst({ where: { userId: user.id, clockOut: null } })
    if (!open) throw userError('You are not clocked in.', 409)
    const now = new Date()
    const done = await tx.timeEntry.updateMany({ where: { id: open.id, clockOut: null }, data: { clockOut: now > open.clockIn ? now : new Date(open.clockIn.getTime() + 1000) } })
    if (done.count !== 1) throw userError('You are not clocked in.', 409)
    await tx.auditLog.create({ data: { actorId: user.id, action: 'staff_time.clock_out', entity: 'TimeEntry', entityId: open.id } })
    return tx.timeEntry.findUniqueOrThrow({ where: { id: open.id } })
  })
}

function times(input: { clockIn?: unknown; clockOut?: unknown }) {
  const start = when(input.clockIn, 'The clock-in time')
  const end = input.clockOut === null || input.clockOut === '' || input.clockOut === undefined ? null : when(input.clockOut, 'The clock-out time')
  if (end && end <= start) throw userError('The clock-out must be after the clock-in.', 400)
  if (end && end.getTime() - start.getTime() > MAX_STINT_MS) throw userError('A stint cannot be longer than a week.', 400)
  return { start, end }
}

// A manager corrects someone's times (a forgotten clock-out), or adds a missed stint. Never their own.
export async function correctStint(manager: { id: string }, id: string, input: { clockIn?: unknown; clockOut?: unknown; note?: unknown }) {
  const { start, end } = times(input)
  const note = String(input.note ?? '').trim().slice(0, 200)
  if (note.length < 3) throw userError('Say why the times are corrected.', 400)
  return db.$transaction(async tx => {
    const before = await tx.timeEntry.findUnique({ where: { id } })
    if (!before) throw userError('Not found.', 404)
    if (before.userId === manager.id) throw userError('Someone else has to correct your own hours.', 403)
    try {
      const after = await tx.timeEntry.update({ where: { id }, data: { clockIn: start, clockOut: end, note, editedById: manager.id, editedAt: new Date() } })
      await tx.auditLog.create({ data: { actorId: manager.id, action: 'staff_time.corrected', entity: 'TimeEntry', entityId: id, metadataJson: JSON.stringify({ userId: before.userId, before: { in: before.clockIn, out: before.clockOut }, after: { in: start, out: end }, note }) } })
      return after
    } catch (e) {
      if (isUniqueConflict(e)) throw userError('That person already has an open stint.', 409)
      throw e
    }
  })
}

export async function addStint(manager: { id: string }, input: { userId?: unknown; clockIn?: unknown; clockOut?: unknown; note?: unknown }) {
  const userId = String(input.userId || '')
  if (userId === manager.id) throw userError('Someone else has to add your own hours.', 403)
  const staff = await db.user.findFirst({ where: { id: userId, role: { not: 'CUSTOMER' } }, select: { id: true } })
  if (!staff) throw userError('Choose a staff member.', 400)
  const { start, end } = times(input)
  if (!end) throw userError('Add the clock-out time too.', 400)
  const note = String(input.note ?? '').trim().slice(0, 200)
  if (note.length < 3) throw userError('Say why the stint is added.', 400)
  return db.$transaction(async tx => {
    const entry = await tx.timeEntry.create({ data: { userId, clockIn: start, clockOut: end, note, editedById: manager.id, editedAt: new Date() } })
    await tx.auditLog.create({ data: { actorId: manager.id, action: 'staff_time.added', entity: 'TimeEntry', entityId: entry.id, metadataJson: JSON.stringify({ userId, in: start, out: end, note }) } })
    return entry
  })
}

export async function saveRates(manager: { id: string }, input: unknown) {
  const rates: Record<string, number> = {}
  if (input && typeof input === 'object') for (const [k, v] of Object.entries(input as object)) {
    const bps = Math.round(Number(v) * 100)
    if (!Number.isFinite(bps) || bps < 0 || bps > MAX_COMMISSION_BPS) throw userError('A commission rate must be between 0% and 50%.', 400)
    if (bps > 0) rates[k] = bps
  }
  const clean = readRates(JSON.stringify(rates))
  await db.$transaction(async tx => {
    await tx.setting.upsert({ where: { key: COMMISSION_KEY }, create: { key: COMMISSION_KEY, value: JSON.stringify(clean) }, update: { value: JSON.stringify(clean) } })
    await tx.auditLog.create({ data: { actorId: manager.id, action: 'staff_time.rates_saved', entity: 'Setting', entityId: COMMISSION_KEY, metadataJson: JSON.stringify(clean) } })
  })
  return clean
}

// Hours, till sales and commission per person for [from, to).
export async function staffReport(from: Date, to: Date, onlyUserId?: string) {
  const now = new Date()
  const [stints, staff, ratesRow] = await Promise.all([
    db.timeEntry.findMany({ where: { ...(onlyUserId ? { userId: onlyUserId } : {}), clockIn: { lt: to }, OR: [{ clockOut: null }, { clockOut: { gt: from } }] }, orderBy: { clockIn: 'desc' }, take: 5000 }),
    db.user.findMany({ where: { role: { not: 'CUSTOMER' }, ...(onlyUserId ? { id: onlyUserId } : {}) }, select: { id: true, name: true, email: true, isActive: true } }),
    db.setting.findUnique({ where: { key: COMMISSION_KEY }, select: { value: true } }),
  ])
  const sales = await db.$queryRaw<{ cashierId: string; net: bigint }[]>`
    SELECT "cashierId", sum("grandTotal" - "taxTotal") AS net FROM "Order"
    WHERE "channel" = 'pos' AND "status" <> 'CANCELLED' AND "cashierId" IS NOT NULL AND "createdAt" >= ${from} AND "createdAt" < ${to}
    GROUP BY 1`
  const refunds = await db.$queryRaw<{ cashierId: string; amount: bigint }[]>`
    SELECT o."cashierId", sum(t."amount") AS amount FROM "PaymentTransaction" t JOIN "Order" o ON o."id" = t."orderId"
    WHERE o."channel" = 'pos' AND o."cashierId" IS NOT NULL AND t."status" = 'refunded' AND t."createdAt" >= ${from} AND t."createdAt" < ${to}
    GROUP BY 1`
  const hours = summarizeHours(stints, from, to, now)
  const rates = readRates(ratesRow?.value)
  const people = staff.map(u => {
    const h = hours.get(u.id) || { minutes: 0, days: 0, long: 0, open: false }
    const net = Number(sales.find(s => s.cashierId === u.id)?.net || 0)
    const back = Number(refunds.find(r => r.cashierId === u.id)?.amount || 0)
    const bps = rates[u.id] || 0
    return { id: u.id, name: u.name || u.email, active: u.isActive, ...h, sales: net, refunds: back, rateBps: bps, commission: commission(net, back, bps).amount }
  }).filter(p => p.active || p.minutes > 0 || p.sales > 0).sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))
  const names = new Map(staff.map(u => [u.id, u.name || u.email]))
  return { people, stints: stints.slice(0, 500).map(s => ({ ...s, name: names.get(s.userId) || 'Staff' })) }
}
