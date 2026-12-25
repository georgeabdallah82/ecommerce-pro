import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { parseDay } from '@/lib/payables-server'
import { checkLines, lbpRateFor, withVat, writeInvoice } from '@/lib/receivables-server'
import { currentRate } from '@/lib/pos-fx'
import { invoiceDocument } from '@/lib/invoice-doc'
import { emailInvoice } from '@/lib/invoice-email'
import { DAY, utcDay } from '@/lib/receivables'

// Repeat invoices (docs/repeat-invoices-2026-12.md): an invoice set up once and issued on a schedule.
// - Every 1, 3, 6 or 12 months, on a day from 1 to 28 (every month has it), from a first date, optionally to a last.
// - The morning job (app/api/internal/daily) issues each one due, as an ordinary invoice dated its scheduled day and
//   due by the customer's terms, then moves the next date on. Its clientRef is repeat:<id>:<date>, so a run that is
//   repeated, or two at once, make one invoice for that date.
// - One invoice per repeat per run: a missed day is caught up the next morning, one at a time.
// - Emailed with its link when asked and the customer has an email address.
// - Paused: skipped until resumed (a resumed one skips the dates it missed). Ended: never again. The amount and
//   schedule never change; a new amount is a new repeat.

type Actor = { id: string }
export const EVERY_MONTHS = [1, 3, 6, 12] as const
export const REPEATS_PER_RUN = 100
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (value: unknown, max: number) => text(value, max) || null
const clientRefOf = (value: unknown) => { const r = text(value, 80); return r && /^[A-Za-z0-9:_-]{8,80}$/.test(r) ? r : null }
const ymd = (d: Date) => d.toISOString().slice(0, 10)

// The date `everyMonths` after `from`, on `dayOfMonth` (1 to 28, so every month has it), at midnight UTC.
export function nextRepeatDate(from: Date, everyMonths: number, dayOfMonth: number) {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + everyMonths, dayOfMonth))
}

// The first date on or after `today` that is on the schedule, for a paused repeat resumed late.
export function catchUpDate(nextOn: Date, everyMonths: number, dayOfMonth: number, today: Date) {
  let d = nextOn
  while (d.getTime() < utcDay(today)) d = nextRepeatDate(d, everyMonths, dayOfMonth)
  return d
}

export async function createRepeatInvoice(actor: Actor, input: { userId?: unknown; startOn?: unknown; everyMonths?: unknown; endOn?: unknown; sendEmail?: unknown; reference?: unknown; notes?: unknown; clientRef?: unknown; lines?: unknown; vatPercent?: unknown; inLbp?: unknown }, now = new Date()) {
  const id = text(input.userId, 64)
  const user = id ? await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } }) : null
  if (!user) throw userError('That customer account is not available.', 404)
  const everyMonths = Number(input.everyMonths)
  if (!(EVERY_MONTHS as readonly number[]).includes(everyMonths)) throw userError('Choose how often: every 1, 3, 6 or 12 months.', 400)
  if (!text(input.startOn, 10)) throw userError('Enter the first invoice date.', 400)
  const startOn = parseDay(input.startOn, 'The first invoice date', new Date(now.getTime() + 400 * DAY))
  if (startOn.getTime() < utcDay(now)) throw userError('The first invoice date cannot be in the past.', 400)
  const dayOfMonth = startOn.getUTCDate()
  if (dayOfMonth > 28) throw userError('Pick a first date from the 1st to the 28th, so every month has that day.', 400)
  const endOn = input.endOn ? parseDay(input.endOn, 'The last date', new Date(now.getTime() + 20 * 366 * DAY)) : null
  if (endOn && endOn < startOn) throw userError('The last date cannot be before the first.', 400)
  const { lines, total, vatBps, vatAmount } = withVat(checkLines(input.lines, 'A repeat invoice'), input.vatPercent)
  const currency = await getStoreCurrency()
  const clientRef = clientRefOf(input.clientRef)
  // In pounds (docs/lbp-invoices-2026-12.md): a rate must be set now; each invoice takes the rate on its own day.
  const inLbp = (await lbpRateFor(input.inLbp, undefined)) !== null
  return db.$transaction(async tx => {
    if (clientRef) {
      const same = await tx.repeatInvoice.findUnique({ where: { clientRef }, include: { lines: true } })
      if (same) { if (same.userId !== user.id) throw userError('This has already been saved for another customer. Start again.', 409); return same }
    }
    const repeat = await tx.repeatInvoice.create({ data: { userId: user.id, currency, total, vatBps, vatAmount, everyMonths, dayOfMonth, nextOn: startOn, endOn, sendEmail: input.sendEmail !== false, inLbp, reference: optional(input.reference, 60), notes: optional(input.notes, 500), createdById: actor.id, clientRef, lines: { create: lines } }, include: { lines: true } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'receivables.repeat_created', entity: 'RepeatInvoice', entityId: repeat.id, metadataJson: JSON.stringify({ userId: user.id, total, everyMonths, startOn: ymd(startOn), endOn: endOn ? ymd(endOn) : null }) } })
    return repeat
  })
}

// Pause, resume or end. Resumed, the next date is the first scheduled one from today.
export async function setRepeatStatus(actor: Actor, id: unknown, to: unknown, now = new Date()) {
  const next = String(to)
  if (!['active', 'paused', 'ended'].includes(next)) throw userError('Unknown change.', 400)
  const repeat = await db.repeatInvoice.findUnique({ where: { id: text(id, 40) } })
  if (!repeat) throw userError('Repeat invoice not found.', 404)
  if (repeat.status === 'ended') throw userError('This repeat invoice has ended. Set up a new one.', 409)
  if (repeat.status === next) return repeat
  const data: { status: string; nextOn?: Date } = { status: next }
  if (next === 'active') data.nextOn = catchUpDate(repeat.nextOn, repeat.everyMonths, repeat.dayOfMonth, now)
  const saved = await db.repeatInvoice.update({ where: { id: repeat.id }, data })
  await db.auditLog.create({ data: { actorId: actor.id, action: `receivables.repeat_${next === 'active' ? 'resumed' : next}`, entity: 'RepeatInvoice', entityId: repeat.id, metadataJson: JSON.stringify({ from: repeat.status, nextOn: ymd(saved.nextOn) }) } })
  return saved
}

// The morning run. site: the store's public address, for the invoice link in the email. only: these repeats (tests).
export async function issueDueRepeatInvoices(now: Date, site: string, only?: string[]) {
  const result = { issued: 0, emailed: 0, ended: 0, failed: 0 }
  const due = await db.repeatInvoice.findMany({ where: { status: 'active', nextOn: { lte: new Date(utcDay(now)) }, ...(only ? { id: { in: only } } : {}) }, orderBy: { nextOn: 'asc' }, take: REPEATS_PER_RUN, select: { id: true } })
  for (const { id } of due) {
    try {
      const made = await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`repeat:${id}`}))`
        const r = await tx.repeatInvoice.findUnique({ where: { id }, include: { lines: true } })
        if (!r || r.status !== 'active' || r.nextOn.getTime() > utcDay(now)) return null
        if (r.endOn && r.nextOn > r.endOn) { await tx.repeatInvoice.update({ where: { id }, data: { status: 'ended' } }); return { ended: true, invoiceId: null, sendEmail: false } }
        // In pounds: the rate in force on the day it is issued; none set any more, then in the store's currency only.
        const lbpRate = r.inLbp ? (await currentRate(tx))?.lbpPerUsd ?? null : null
        const { invoice } = await writeInvoice(tx, { id: r.createdById }, {
          userId: r.userId, issuedOn: r.nextOn, reference: r.reference, notes: r.notes, clientRef: `repeat:${r.id}:${ymd(r.nextOn)}`, currency: r.currency,
          lines: r.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total, productId: l.productId })), total: r.total, vatBps: r.vatBps, vatAmount: r.vatAmount, lbpRate,
          from: { repeat: r.id, scheduledOn: ymd(r.nextOn) },
        })
        const following = nextRepeatDate(r.nextOn, r.everyMonths, r.dayOfMonth)
        const finished = !!r.endOn && following > r.endOn
        await tx.repeatInvoice.update({ where: { id }, data: { nextOn: following, issuedCount: { increment: 1 }, lastInvoiceId: invoice.id, lastError: null, ...(finished ? { status: 'ended' } : {}) } })
        return { ended: finished, invoiceId: invoice.id, sendEmail: r.sendEmail }
      })
      if (!made) continue
      if (made.invoiceId) result.issued += 1
      if (made.ended) result.ended += 1
      if (made.invoiceId && made.sendEmail) {
        const doc = await invoiceDocument(made.invoiceId)
        const sent = await emailInvoice(doc, site).catch(e => { console.error('[repeat] email failed', e); return { sent: false, skipped: false } })
        if (sent.sent) { result.emailed += 1; await db.auditLog.create({ data: { action: 'receivables.invoice_emailed', entity: 'CustomerInvoice', entityId: doc.id, metadataJson: JSON.stringify({ number: doc.number, to: doc.customer.email, due: doc.due, repeat: id }) } }) }
      }
    } catch (e) {
      // A month whose books are closed, a customer removed: kept on the repeat for staff, tried again tomorrow.
      result.failed += 1
      const message = e instanceof Error ? e.message.slice(0, 300) : 'Could not issue the invoice'
      await db.repeatInvoice.update({ where: { id }, data: { lastError: message } }).catch(() => undefined)
      console.error('[repeat] could not issue', id, message)
    }
  }
  return result
}

// The repeats for the staff screens: everyone's, or one customer's.
export async function listRepeatInvoices(userId?: string) {
  // Active first, then paused, then ended; each by its next date.
  const order: Record<string, number> = { active: 0, paused: 1, ended: 2 }
  const rows = (await db.repeatInvoice.findMany({ where: userId ? { userId } : {}, orderBy: { nextOn: 'asc' }, include: { lines: true }, take: 500 })).sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3))
  const ids = [...new Set(rows.map(r => r.userId))]
  const [users, last] = await Promise.all([
    ids.length ? db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [],
    db.customerInvoice.findMany({ where: { id: { in: rows.map(r => r.lastInvoiceId).filter(Boolean) as string[] } }, select: { id: true, number: true } }),
  ])
  return rows.map(r => {
    const u = users.find(x => x.id === r.userId)
    return {
      id: r.id, userId: r.userId, customer: u?.name?.trim() || u?.email || 'Unknown', total: r.total, currency: r.currency, everyMonths: r.everyMonths, dayOfMonth: r.dayOfMonth,
      nextOn: r.nextOn.toISOString(), endOn: r.endOn?.toISOString() ?? null, status: r.status, sendEmail: r.sendEmail, inLbp: r.inLbp, issuedCount: r.issuedCount, lastError: r.lastError,
      lastInvoice: last.find(i => i.id === r.lastInvoiceId) ?? null, summary: r.lines.map(l => l.description).join(', ').slice(0, 120),
    }
  })
}
