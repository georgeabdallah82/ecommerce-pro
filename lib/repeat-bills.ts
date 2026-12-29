import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { supplierKey } from '@/lib/suppliers'
import { createBill } from '@/lib/payables-server'
import { MAX_AMOUNT } from '@/lib/payables'
import { DAY, utcDay } from '@/lib/receivables'
import { EVERY_MONTHS, catchUpDate, nextRepeatDate } from '@/lib/repeat-invoices'

// Repeat supplier bills (docs/repeat-bills-2026-12.md): rent, internet, a cleaner, set up once.
// - Every 1, 3, 6 or 12 months on a day from 1 to 28, from a first date, optionally to a last one; the same schedule
//   rules as repeat invoices (lib/repeat-invoices.ts).
// - The morning job (app/api/internal/daily) makes each one due as an ordinary supplier bill (lib/payables-server.ts
//   createBill), dated its scheduled day and due by the supplier's terms, so it shows in what is owed, gets paid like
//   any bill and reaches the books. Its clientRef is repeatbill:<id>:<date>: a repeated run makes one bill.
// - One bill per repeat per run: a missed day is caught up the next morning, one at a time.
// - Until then the cash forecast counts each one still to come (lib/cash-forecast-server.ts).
// - Paused: skipped until resumed (resumed, it skips the dates it missed). Ended: never again. The amount never
//   changes; a new amount is a new repeat.

type Actor = { id: string }
export const REPEAT_BILLS_PER_RUN = 100
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }
const day = (value: unknown, label: string) => {
  const raw = text(value, 10)
  const t = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T00:00:00Z`) : NaN
  if (!Number.isFinite(t)) throw userError(`${label} must be a date like 2027-01-01.`, 400)
  return new Date(t)
}
const cents = (value: unknown, label: string, min: number) => {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > MAX_AMOUNT) throw userError(`${label} must be between ${(min / 100).toFixed(2)} and ${(MAX_AMOUNT / 100).toLocaleString('en-US')}.`, 400)
  return n
}

export async function createRepeatBill(actor: Actor, input: { supplierName?: unknown; description?: unknown; total?: unknown; vatAmount?: unknown; startOn?: unknown; everyMonths?: unknown; endOn?: unknown; reference?: unknown; notes?: unknown; clientRef?: unknown }, now = new Date()) {
  const supplierName = text(input.supplierName, 80)
  if (!supplierName) throw userError('Choose the supplier.', 400)
  const description = text(input.description, 200)
  if (!description) throw userError('Say what the bill is for, like "Shop rent".', 400)
  const total = cents(input.total, 'The amount', 1)
  const vatAmount = input.vatAmount === undefined || input.vatAmount === null || input.vatAmount === '' ? 0 : cents(input.vatAmount, 'The VAT', 0)
  if (vatAmount >= total) throw userError('The VAT must be less than the amount.', 400)
  const everyMonths = Number(input.everyMonths)
  if (!(EVERY_MONTHS as readonly number[]).includes(everyMonths)) throw userError('Choose how often: every 1, 3, 6 or 12 months.', 400)
  if (!text(input.startOn, 10)) throw userError('Enter the first bill date.', 400)
  const startOn = day(input.startOn, 'The first bill date')
  if (startOn.getTime() < utcDay(now)) throw userError('The first bill date cannot be in the past.', 400)
  if (startOn.getTime() > utcDay(now) + 400 * DAY) throw userError('The first bill date must be within about a year.', 400)
  const dayOfMonth = startOn.getUTCDate()
  if (dayOfMonth > 28) throw userError('Pick a first date from the 1st to the 28th, so every month has that day.', 400)
  const endOn = input.endOn ? day(input.endOn, 'The last date') : null
  if (endOn && endOn < startOn) throw userError('The last date cannot be before the first.', 400)
  const currency = await getStoreCurrency()
  const clientRef = clientRefOf(input.clientRef)
  return db.$transaction(async tx => {
    if (clientRef) { const same = await tx.repeatBill.findUnique({ where: { clientRef } }); if (same) return same }
    const repeat = await tx.repeatBill.create({ data: { supplierName, supplierKey: supplierKey(supplierName), description, currency, total, vatAmount, everyMonths, dayOfMonth, nextOn: startOn, endOn, reference: optional(input.reference, 60), notes: optional(input.notes, 500), createdById: actor.id, clientRef } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'payables.repeat_created', entity: 'RepeatBill', entityId: repeat.id, metadataJson: JSON.stringify({ supplier: supplierName, description, total, vatAmount, everyMonths, startOn: ymd(startOn), endOn: endOn ? ymd(endOn) : null }) } })
    return repeat
  })
}

// Pause, resume or end. Resumed, the next date is the first scheduled one from today.
export async function setRepeatBillStatus(actor: Actor, id: unknown, to: unknown, now = new Date()) {
  const next = String(to)
  if (!['active', 'paused', 'ended'].includes(next)) throw userError('Unknown change.', 400)
  const repeat = await db.repeatBill.findUnique({ where: { id: text(id, 40) } })
  if (!repeat) throw userError('Repeat bill not found.', 404)
  if (repeat.status === 'ended') throw userError('This repeat bill has ended. Set up a new one.', 409)
  if (repeat.status === next) return repeat
  const data: { status: string; nextOn?: Date } = { status: next }
  if (next === 'active') data.nextOn = catchUpDate(repeat.nextOn, repeat.everyMonths, repeat.dayOfMonth, now)
  const saved = await db.repeatBill.update({ where: { id: repeat.id }, data })
  await db.auditLog.create({ data: { actorId: actor.id, action: `payables.repeat_${next === 'active' ? 'resumed' : next}`, entity: 'RepeatBill', entityId: repeat.id, metadataJson: JSON.stringify({ from: repeat.status, nextOn: ymd(saved.nextOn) }) } })
  return saved
}

// The morning run: each repeat due today or earlier makes its bill, then moves on. only: these repeats (tests).
export async function issueDueRepeatBills(now: Date, only?: string[]) {
  const result = { issued: 0, ended: 0, failed: 0 }
  const due = await db.repeatBill.findMany({ where: { status: 'active', nextOn: { lte: new Date(utcDay(now)) }, ...(only ? { id: { in: only } } : {}) }, orderBy: { nextOn: 'asc' }, take: REPEAT_BILLS_PER_RUN, select: { id: true } })
  for (const { id } of due) {
    let ref = ''
    try {
      const r = await db.repeatBill.findUnique({ where: { id } })
      if (!r || r.status !== 'active' || r.nextOn.getTime() > utcDay(now)) continue
      if (r.endOn && r.nextOn > r.endOn) { await db.repeatBill.update({ where: { id }, data: { status: 'ended' } }); result.ended += 1; continue }
      // The bill: its own clientRef makes a repeated run (or two at once) find the same bill instead of a second one.
      ref = `repeatbill:${r.id}:${ymd(r.nextOn)}`
      // Made in the name of whoever set it up (the activity log's actor); nobody, if that account is gone.
      const owner = r.createdById ? await db.user.findUnique({ where: { id: r.createdById }, select: { id: true } }) : null
      const bill = await createBill({ id: owner?.id ?? (null as unknown as string) }, {
        supplierName: r.supplierName, issuedOn: ymd(r.nextOn), currency: r.currency, reference: r.reference, notes: r.notes ? `${r.notes} (repeat bill)` : 'Repeat bill',
        clientRef: ref, vatAmount: r.vatAmount, lines: [{ description: r.description, quantity: 1, unitCost: r.total - r.vatAmount }],
      }, now)
      // Moved on only from the date this run billed, so a run racing another can't skip a date.
      const following = nextRepeatDate(r.nextOn, r.everyMonths, r.dayOfMonth)
      const finished = !!r.endOn && following > r.endOn
      const moved = await db.repeatBill.updateMany({ where: { id, nextOn: r.nextOn, status: 'active' }, data: { nextOn: following, issuedCount: { increment: 1 }, lastBillId: bill.id, lastError: null, ...(finished ? { status: 'ended' } : {}) } })
      if (moved.count) { result.issued += 1; if (finished) result.ended += 1 }
    } catch (e) {
      // Another run made this bill at the same moment (its reference is taken): nothing went wrong.
      if (ref && await db.supplierBill.findUnique({ where: { clientRef: ref }, select: { id: true } }).catch(() => null)) continue
      // A month whose books are closed: kept on the repeat for staff, tried again tomorrow.
      result.failed += 1
      const message = e instanceof Error ? e.message.slice(0, 300) : 'Could not make the bill'
      await db.repeatBill.update({ where: { id }, data: { lastError: message } }).catch(() => undefined)
      console.error('[repeat-bill] could not make the bill', id, message)
    }
  }
  return result
}

export async function listRepeatBills() {
  const order: Record<string, number> = { active: 0, paused: 1, ended: 2 }
  const rows = (await db.repeatBill.findMany({ orderBy: { nextOn: 'asc' }, take: 500 })).sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3))
  const last = await db.supplierBill.findMany({ where: { id: { in: rows.map(r => r.lastBillId).filter(Boolean) as string[] } }, select: { id: true, number: true } })
  return rows.map(r => ({
    id: r.id, supplierName: r.supplierName, supplierKey: r.supplierKey, description: r.description, total: r.total, vatAmount: r.vatAmount, currency: r.currency,
    everyMonths: r.everyMonths, dayOfMonth: r.dayOfMonth, nextOn: r.nextOn.toISOString(), endOn: r.endOn?.toISOString() ?? null, status: r.status,
    issuedCount: r.issuedCount, lastError: r.lastError, lastBill: last.find(b => b.id === r.lastBillId) ?? null,
  }))
}
