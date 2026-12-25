import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { staffReport } from '@/lib/staff-time'
import { MAX_AMOUNT } from '@/lib/payables'
import { PAY_KINDS, PAY_METHODS, monthLabel, monthRange, payLine, validMonth, type PayKind } from '@/lib/payroll-math'

// Payroll from staff time (docs/payroll-2026-12.md): pay settings, advances, and each month's payroll.
// - A payroll is prepared as a draft from everyone with pay set: salary or clocked hours, their till commission, minus
//   what they still owe from advances. Bonuses, deductions and notes are added on the draft; preparing again keeps them.
// - Paid, it is final (the database refuses any change) and goes to the books with the advances it took back.

type Actor = { id: string }
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const cents = (v: unknown, what: string, { min = 0, allowEmpty = true } = {}) => {
  if (allowEmpty && (v === undefined || v === null || v === '')) return 0
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > MAX_AMOUNT) throw userError(`${what} must be an amount of ${(min / 100).toFixed(2)} or more.`, 400)
  return n
}
const log = (actorId: string, action: string, entity: string, entityId: string, metadata: unknown, tx: any = db) =>
  tx.auditLog.create({ data: { actorId, action, entity, entityId, metadataJson: JSON.stringify(metadata) } })
const thisMonth = () => new Date().toISOString().slice(0, 7)
const lockPayroll = (tx: any) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('payroll'))`

// What each person still owes from advances: advances not voided, less what paid payrolls took back.
export async function outstandingAdvances(client: any = db): Promise<Map<string, number>> {
  const [given, back] = await Promise.all([
    client.staffAdvance.groupBy({ by: ['userId'], where: { voidedAt: null }, _sum: { amount: true } }),
    client.payrollLine.groupBy({ by: ['userId'], where: { run: { status: 'PAID' } }, _sum: { advance: true } }),
  ])
  const out = new Map<string, number>()
  for (const g of given) out.set(g.userId, g._sum.amount ?? 0)
  for (const b of back) out.set(b.userId, (out.get(b.userId) ?? 0) - (b._sum.advance ?? 0))
  return out
}

export async function loadPayroll() {
  const [staff, pay, advances, runs, owed] = await Promise.all([
    db.user.findMany({ where: { role: { not: 'CUSTOMER' } }, select: { id: true, name: true, email: true, isActive: true, role: true }, orderBy: { name: 'asc' } }),
    db.staffPay.findMany(),
    db.staffAdvance.findMany({ orderBy: { paidOn: 'desc' }, take: 200 }),
    db.payrollRun.findMany({ orderBy: { month: 'desc' }, take: 36, include: { _count: { select: { lines: true } } } }),
    outstandingAdvances(),
  ])
  const name = (id: string) => { const u = staff.find(s => s.id === id); return u?.name?.trim() || u?.email || 'Staff' }
  return {
    people: staff.filter(u => u.isActive || pay.some(p => p.userId === u.id)).map(u => {
      const p = pay.find(x => x.userId === u.id)
      return { id: u.id, name: name(u.id), active: u.isActive, pay: p ? { kind: p.kind, amount: p.amount, includeCommission: p.includeCommission } : null, owes: Math.max(0, owed.get(u.id) ?? 0) }
    }),
    advances: advances.map(a => ({ id: a.id, userId: a.userId, name: name(a.userId), amount: a.amount, method: a.method, paidOn: a.paidOn.toISOString().slice(0, 10), note: a.note, voidedAt: a.voidedAt?.toISOString() ?? null, voidReason: a.voidReason })),
    runs: runs.map(r => ({ id: r.id, month: r.month, label: monthLabel(r.month), status: r.status, total: r.total, people: r._count.lines, paidOn: r.paidOn?.toISOString().slice(0, 10) ?? null, method: r.method })),
    thisMonth: thisMonth(),
  }
}

export async function loadRun(id: string) {
  const run = await db.payrollRun.findUnique({ where: { id: text(id, 40) }, include: { lines: { orderBy: { name: 'asc' } } } })
  if (!run) return null
  return { ...run, label: monthLabel(run.month), paidOn: run.paidOn?.toISOString().slice(0, 10) ?? null, createdAt: run.createdAt.toISOString(), updatedAt: run.updatedAt.toISOString() }
}

export async function savePay(actor: Actor, input: { userId?: unknown; kind?: unknown; amount?: unknown; includeCommission?: unknown }) {
  const userId = text(input.userId, 40)
  const user = await db.user.findFirst({ where: { id: userId, role: { not: 'CUSTOMER' } }, select: { id: true, name: true, email: true } })
  if (!user) throw userError('Pay is set for staff only.', 404)
  if (input.kind === null || input.kind === '') {
    await db.staffPay.deleteMany({ where: { userId } })
    await log(actor.id, 'payroll.pay_removed', 'User', userId, {})
    return null
  }
  const kind = String(input.kind) as PayKind
  if (!(PAY_KINDS as readonly string[]).includes(kind)) throw userError('Choose a monthly salary or an hourly rate.', 400)
  const amount = cents(input.amount, kind === 'MONTHLY' ? 'The monthly salary' : 'The hourly rate', { min: 1, allowEmpty: false })
  if (amount > 100_000_000) throw userError('That is more than one person\'s pay can be.', 400)
  const data = { kind, amount, includeCommission: input.includeCommission !== false, updatedById: actor.id }
  const row = await db.staffPay.upsert({ where: { userId }, create: { userId, ...data }, update: data })
  await log(actor.id, 'payroll.pay_set', 'User', userId, { kind, amount, includeCommission: data.includeCommission })
  return row
}

export async function recordAdvance(actor: Actor, input: { userId?: unknown; amount?: unknown; method?: unknown; paidOn?: unknown; note?: unknown; clientRef?: unknown }) {
  const userId = text(input.userId, 40)
  const user = await db.user.findFirst({ where: { id: userId, role: { not: 'CUSTOMER' } }, select: { id: true } })
  if (!user) throw userError('Advances are for staff only.', 404)
  const amount = cents(input.amount, 'The advance', { min: 1, allowEmpty: false })
  if (amount > 100_000_000) throw userError('That advance is too large.', 400)
  const method = String(input.method)
  if (!(PAY_METHODS as readonly string[]).includes(method)) throw userError('Choose how it was paid.', 400)
  const day = text(input.paidOn, 10) || new Date().toISOString().slice(0, 10)
  const paidOn = new Date(`${day}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(paidOn.getTime())) throw userError('The date is not a date.', 400)
  if (paidOn.getTime() > Date.now() + 86_400_000) throw userError('An advance cannot be dated in the future.', 400)
  const clientRef = text(input.clientRef, 80) || null
  if (clientRef) { const again = await db.staffAdvance.findUnique({ where: { clientRef } }); if (again) return again }
  try {
    const a = await db.staffAdvance.create({ data: { userId, amount, method, paidOn, note: text(input.note, 300) || null, createdById: actor.id, clientRef } })
    await log(actor.id, 'payroll.advance_paid', 'StaffAdvance', a.id, { userId, amount, method, paidOn: day })
    return a
  } catch (e) {
    if (clientRef && (e as { code?: string })?.code === 'P2002') { const again = await db.staffAdvance.findUnique({ where: { clientRef } }); if (again) return again }
    throw e
  }
}

export async function voidAdvance(actor: Actor, id: unknown, reason: unknown) {
  const why = text(reason, 300)
  if (why.length < 3) throw userError('Say why (at least 3 letters).', 400)
  return db.$transaction(async tx => {
    await lockPayroll(tx)
    const a = await tx.staffAdvance.findUnique({ where: { id: text(id, 40) } })
    if (!a) throw userError('Advance not found.', 404)
    if (a.voidedAt) throw userError('This advance was already voided.', 409)
    const owed = (await outstandingAdvances(tx)).get(a.userId) ?? 0
    if (owed < a.amount) throw userError('A payroll already took this advance back, so it cannot be voided.', 409)
    const done = await tx.staffAdvance.update({ where: { id: a.id }, data: { voidedAt: new Date(), voidedById: actor.id, voidReason: why } })
    await log(actor.id, 'payroll.advance_voided', 'StaffAdvance', a.id, { userId: a.userId, amount: a.amount, reason: why }, tx)
    return done
  })
}

// A month's payroll as a draft: everyone with pay set. Prepared again, it is rebuilt from today's hours, commission and
// advances, keeping each person's bonus, deductions and note.
export async function prepareRun(actor: Actor, monthInput: unknown) {
  const month = text(monthInput, 7)
  if (!validMonth(month)) throw userError('Choose a month.', 400)
  if (month > thisMonth()) throw userError('A payroll is for this month or one before it.', 400)
  const { from, to } = monthRange(month)
  const report = await staffReport(from, to)
  return db.$transaction(async tx => {
    await lockPayroll(tx)
    const existing = await tx.payrollRun.findUnique({ where: { month }, include: { lines: true } })
    if (existing?.status === 'PAID') throw userError(`The payroll for ${monthLabel(month)} is paid and cannot change.`, 409)
    const [pay, staff, owed] = await Promise.all([
      tx.staffPay.findMany(),
      tx.user.findMany({ where: { role: { not: 'CUSTOMER' } }, select: { id: true, name: true, email: true } }),
      outstandingAdvances(tx),
    ])
    if (!pay.length) throw userError('Set what at least one person is paid first (Pay, above).', 400)
    const run = existing ?? await tx.payrollRun.create({ data: { month, createdById: actor.id } })
    if (existing) await tx.payrollLine.deleteMany({ where: { runId: run.id } })
    let total = 0
    for (const p of pay) {
      const u = staff.find(s => s.id === p.userId)
      if (!u) continue
      const r = report.people.find(x => x.id === p.userId)
      const kept = existing?.lines.find(l => l.userId === p.userId)
      const line = payLine({ kind: p.kind as PayKind, amount: p.amount, includeCommission: p.includeCommission, minutes: r?.minutes ?? 0, commission: r?.commission ?? 0, outstanding: owed.get(p.userId) ?? 0, bonus: kept?.bonus, deductions: kept?.deductions })
      await tx.payrollLine.create({ data: { runId: run.id, userId: p.userId, name: u.name?.trim() || u.email, kind: p.kind, ...line, note: kept?.note ?? null } })
      total += line.net
    }
    const saved = await tx.payrollRun.update({ where: { id: run.id }, data: { total } })
    await log(actor.id, existing ? 'payroll.prepared_again' : 'payroll.prepared', 'PayrollRun', run.id, { month, total, people: pay.length }, tx)
    return saved
  })
}

// A bonus, deductions or a note on one person's line of a draft.
export async function updateLine(actor: Actor, input: { lineId?: unknown; bonus?: unknown; deductions?: unknown; note?: unknown }) {
  return db.$transaction(async tx => {
    await lockPayroll(tx)
    const line = await tx.payrollLine.findUnique({ where: { id: text(input.lineId, 40) }, include: { run: true } })
    if (!line) throw userError('Line not found.', 404)
    if (line.run.status === 'PAID') throw userError('This payroll is paid and cannot change.', 409)
    const bonus = cents(input.bonus, 'The bonus'), deductions = cents(input.deductions, 'The deductions')
    const gross = line.base + line.commission + bonus
    if (deductions > gross) throw userError('Deductions cannot be more than the pay.', 400)
    const owed = ((await outstandingAdvances(tx)).get(line.userId) ?? 0)
    const advance = Math.min(Math.max(0, owed), gross - deductions)
    const net = gross - deductions - advance
    const saved = await tx.payrollLine.update({ where: { id: line.id }, data: { bonus, deductions, advance, net, note: text(input.note, 300) || null } })
    const all = await tx.payrollLine.findMany({ where: { runId: line.runId }, select: { net: true } })
    await tx.payrollRun.update({ where: { id: line.runId }, data: { total: all.reduce((n, l) => n + l.net, 0) } })
    await log(actor.id, 'payroll.line_changed', 'PayrollRun', line.runId, { userId: line.userId, bonus, deductions, net }, tx)
    return saved
  })
}

// Paid: final. Each line's advance must still be owed (another payroll may have taken it back meanwhile).
export async function payRun(actor: Actor, input: { id?: unknown; method?: unknown; paidOn?: unknown }) {
  const method = String(input.method)
  if (!(PAY_METHODS as readonly string[]).includes(method)) throw userError('Choose how the payroll was paid.', 400)
  const day = text(input.paidOn, 10) || new Date().toISOString().slice(0, 10)
  const paidOn = new Date(`${day}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(paidOn.getTime()) || paidOn.getTime() > Date.now() + 86_400_000) throw userError('The pay date must be today or before.', 400)
  return db.$transaction(async tx => {
    await lockPayroll(tx)
    const run = await tx.payrollRun.findUnique({ where: { id: text(input.id, 40) }, include: { lines: true } })
    if (!run) throw userError('Payroll not found.', 404)
    if (run.status === 'PAID') throw userError('This payroll is already paid.', 409)
    if (!run.lines.length) throw userError('This payroll has nobody on it.', 400)
    const owed = await outstandingAdvances(tx)
    for (const l of run.lines) if (l.advance > Math.max(0, owed.get(l.userId) ?? 0)) throw userError(`${l.name}'s advances changed since this was prepared. Prepare it again, then pay.`, 409)
    const total = run.lines.reduce((n, l) => n + l.net, 0)
    const paid = await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'PAID', method, paidOn, paidById: actor.id, total } })
    await log(actor.id, 'payroll.paid', 'PayrollRun', run.id, { month: run.month, total, method, paidOn: day, people: run.lines.length }, tx)
    return paid
  })
}

export async function deleteDraft(actor: Actor, id: unknown) {
  const run = await db.payrollRun.findUnique({ where: { id: text(id, 40) } })
  if (!run) throw userError('Payroll not found.', 404)
  if (run.status === 'PAID') throw userError('A paid payroll is kept for good.', 409)
  await db.payrollRun.delete({ where: { id: run.id } })
  await log(actor.id, 'payroll.draft_deleted', 'PayrollRun', run.id, { month: run.month })
}

// Salaries still to pay, for the cash forecast (lib/cash-forecast-server.ts): each month's pay on its last day, for
// months whose payroll is not paid yet. Hourly pay is estimated from the last 30 days' hours.
export async function upcomingPayroll(now: Date, months: number) {
  const pay = await db.staffPay.findMany()
  if (!pay.length) return []
  const paid = new Set((await db.payrollRun.findMany({ where: { status: 'PAID' }, select: { month: true } })).map(r => r.month))
  const recent = pay.some(p => p.kind === 'HOURLY') ? await staffReport(new Date(now.getTime() - 30 * 86_400_000), now) : null
  const monthly = pay.reduce((n, p) => n + (p.kind === 'MONTHLY' ? p.amount : Math.round((recent?.people.find(x => x.id === p.userId)?.minutes ?? 0) * p.amount / 60)), 0)
  if (monthly <= 0) return []
  const out: { month: string; on: Date; amount: number }[] = []
  for (let i = 0; i < months; i++) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1))
    const month = first.toISOString().slice(0, 7)
    if (paid.has(month)) continue
    out.push({ month, on: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)), amount: monthly })
  }
  return out
}
