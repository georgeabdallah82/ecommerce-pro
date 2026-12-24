import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { DAY, openItems, reminderLines, termsOf, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { sendCustomerReminderEmail } from '@/lib/email'
import { invoiceLink, linkState } from '@/lib/invoice-access'

// Automatic overdue reminders (docs/receivables-reminders-2026-12.md). Off until the owner turns them on in Customer
// accounts. Once a day (app/api/internal/daily), a customer with something overdue gets an email:
// - the first once their oldest overdue charge is `afterDays` past due;
// - then every `everyDays` at most, counting reminders staff sent by hand too;
// - at most `max` automatic ones while the same charge stays the oldest overdue (paid, the count starts again);
// - never to a customer whose automatic reminders are off, or without a real email address (WhatsApp is sent by hand).
// The email lists each overdue invoice with its private link, where the customer can view it and pay by card.
// Each one is in the activity log as receivables.reminder_sent with auto: true.

export const REMINDER_SETTINGS_KEY = 'receivables.autoReminders'
export type ReminderSettings = { on: boolean; afterDays: number; everyDays: number; max: number }
export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = { on: false, afterDays: 3, everyDays: 7, max: 3 }
export const REMINDER_LIMITS = { afterDays: [1, 60], everyDays: [3, 60], max: [1, 10] } as const
export const REMINDERS_PER_RUN = 50

const whole = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = Number(v)
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback
}

export function parseReminderSettings(raw: string | null | undefined): ReminderSettings {
  try {
    const v = JSON.parse(raw || '{}') as Record<string, unknown>
    return {
      on: v.on === true,
      afterDays: whole(v.afterDays, REMINDER_LIMITS.afterDays, DEFAULT_REMINDER_SETTINGS.afterDays),
      everyDays: whole(v.everyDays, REMINDER_LIMITS.everyDays, DEFAULT_REMINDER_SETTINGS.everyDays),
      max: whole(v.max, REMINDER_LIMITS.max, DEFAULT_REMINDER_SETTINGS.max),
    }
  } catch { return { ...DEFAULT_REMINDER_SETTINGS } }
}

// Whether a customer is due an automatic reminder today, and if not, why not (shown to staff, and tested).
export function reminderDue(p: { overdueDays: number; lastReminderAt: Date | null; autoSinceOldestDue: number; remindersOff: boolean; hasEmail: boolean }, s: ReminderSettings, now = new Date()): { due: boolean; why: string } {
  if (!s.on) return { due: false, why: 'Automatic reminders are off' }
  if (p.remindersOff) return { due: false, why: 'Off for this customer' }
  if (!p.hasEmail) return { due: false, why: 'No email address' }
  if (p.overdueDays < s.afterDays) return { due: false, why: p.overdueDays > 0 ? `Overdue ${p.overdueDays} day${p.overdueDays === 1 ? '' : 's'}; the first goes at ${s.afterDays}` : 'Nothing overdue' }
  if (p.lastReminderAt && now.getTime() - p.lastReminderAt.getTime() < s.everyDays * DAY - 2 * 3_600_000) return { due: false, why: `Reminded on ${p.lastReminderAt.toISOString().slice(0, 10)}` }
  if (p.autoSinceOldestDue >= s.max) return { due: false, why: `Sent ${s.max} already for this overdue amount` }
  return { due: true, why: 'Due' }
}

export async function readReminderSettings() {
  return parseReminderSettings((await db.setting.findUnique({ where: { key: REMINDER_SETTINGS_KEY } }))?.value)
}

export async function saveReminderSettings(actor: { id: string }, input: Record<string, unknown>) {
  const check = (v: unknown, [lo, hi]: readonly [number, number], what: string) => {
    const n = Number(v)
    if (!Number.isInteger(n) || n < lo || n > hi) throw userError(`${what} must be a whole number from ${lo} to ${hi}.`, 400)
    return n
  }
  const next: ReminderSettings = {
    on: input.on === true,
    afterDays: check(input.afterDays, REMINDER_LIMITS.afterDays, 'Days after the due date'),
    everyDays: check(input.everyDays, REMINDER_LIMITS.everyDays, 'Days between reminders'),
    max: check(input.max, REMINDER_LIMITS.max, 'The most reminders'),
  }
  const value = JSON.stringify(next)
  await db.setting.upsert({ where: { key: REMINDER_SETTINGS_KEY }, create: { key: REMINDER_SETTINGS_KEY, value }, update: { value } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.reminder_settings', entity: 'Setting', entityId: REMINDER_SETTINGS_KEY, metadataJson: value } })
  return next
}

export async function setCustomerRemindersOff(actor: { id: string }, userId: unknown, off: unknown) {
  const id = String(userId ?? '').slice(0, 64)
  const user = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw userError('That customer account is not available.', 404)
  const remindersOff = off === true
  await db.customerAccount.upsert({ where: { userId: user.id }, create: { userId: user.id, remindersOff, updatedById: actor.id }, update: { remindersOff, updatedById: actor.id } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.reminders_switched', entity: 'User', entityId: user.id, metadataJson: JSON.stringify({ off: remindersOff }) } })
  return { remindersOff }
}

const realEmail = (e: string | null | undefined) => !!e && e.includes('@') && !/@phone\.invalid$/i.test(e)
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// The daily run. site: the store's public address, for the invoice links. only: these customers alone (tests).
export async function runAutomaticReminders(now: Date, site: string, only?: string[]) {
  const settings = await readReminderSettings()
  const result = { sent: 0, skipped: 0, failed: 0, considered: 0, note: '' }
  if (!settings.on) return { ...result, note: 'Turned off in Customer accounts' }
  const currency = await getStoreCurrency()
  // Customers with a charge past its due date: everyone with a charge, narrowed below by the open items.
  const charged = await db.customerAccountEntry.groupBy({ by: ['userId'], where: { amount: { gt: 0 }, currency, ...(only ? { userId: { in: only } } : {}) } })
  const ids = charged.map(c => c.userId)
  if (!ids.length) return result
  const [accounts, users, entries, invoices, reminders] = await Promise.all([
    db.customerAccount.findMany({ where: { userId: { in: ids } }, select: { userId: true, termsDays: true, remindersOff: true } }),
    db.user.findMany({ where: { id: { in: ids }, role: 'CUSTOMER' }, select: { id: true, name: true, email: true } }),
    db.customerAccountEntry.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    db.customerInvoice.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, number: true, dueOn: true, voidedAt: true, total: true, currency: true, linkOffAt: true, linkExpiresOn: true, linkVersion: true } }),
    db.auditLog.findMany({ where: { action: 'receivables.reminder_sent', entityId: { in: ids }, createdAt: { gte: new Date(now.getTime() - 400 * DAY) } }, select: { entityId: true, createdAt: true, metadataJson: true }, orderBy: { createdAt: 'desc' } }),
  ])
  const shop = (await getStoreIdentity()).name
  for (const user of users) {
    if (result.sent >= REMINDERS_PER_RUN) break
    const account = accounts.find(a => a.userId === user.id)
    const mine = invoices.filter(i => i.userId === user.id)
    const r = openItems(entries.filter(e => e.userId === user.id) as EntryRow[], mine as InvoiceRow[], termsOf(account?.termsDays ?? 30), now)
    if (r.overdue <= 0) continue
    result.considered += 1
    const sent = reminders.filter(x => x.entityId === user.id)
    const auto = sent.filter(x => { try { return JSON.parse(x.metadataJson || '{}').auto === true } catch { return false } })
    const verdict = reminderDue({
      overdueDays: r.maxOverdueDays, lastReminderAt: sent[0]?.createdAt ?? null,
      autoSinceOldestDue: r.oldestDue ? auto.filter(x => x.createdAt >= new Date(r.oldestDue!)).length : 0,
      remindersOff: account?.remindersOff ?? false, hasEmail: realEmail(user.email),
    }, settings, now)
    if (!verdict.due) continue
    // The slot is taken in the database first: a run that overlaps (or a staff member pressing Remind) sends one email.
    const mark = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reminder:${user.id}`}))`
      const recent = await tx.auditLog.findFirst({ where: { action: 'receivables.reminder_sent', entityId: user.id, createdAt: { gte: new Date(now.getTime() - (settings.everyDays * DAY - 2 * 3_600_000)) } }, select: { id: true } })
      if (recent) return null
      return tx.auditLog.create({ data: { action: 'receivables.reminder_sent', entity: 'User', entityId: user.id, metadataJson: JSON.stringify({ auto: true, channel: 'email', owed: r.owed, overdue: r.overdue, oldestDue: r.oldestDue }) } })
    })
    if (!mark) { result.skipped += 1; continue }
    const overdueInvoices = r.items.filter(i => i.overdueDays > 0 && i.invoiceId).map(i => ({ item: i, inv: mine.find(x => x.id === i.invoiceId)! })).filter(x => x.inv)
    const lines = [
      ...reminderLines({ name: user.name || '', shop, currency, owed: r.owed, overdue: r.overdue, oldestDue: r.oldestDue }),
      ...overdueInvoices.flatMap(({ item, inv }) => [`Invoice ${inv.number}: ${money(item.open, inv.currency)} was due on ${item.dueOn.slice(0, 10)}.${site && linkState(inv, now) === 'on' ? ` View and pay it here: ${invoiceLink(inv.id, site, inv.linkVersion)}` : ''}`]),
    ]
    const res = await sendCustomerReminderEmail(user.email, { shop, lines, subject: `Payment reminder from ${shop}` }).catch(e => { console.error('[reminders] email failed', e); return { sent: false, skipped: false } })
    if (res.sent) { result.sent += 1; continue }
    // Not sent: the mark comes off, so it doesn't count and tomorrow tries again.
    await db.auditLog.delete({ where: { id: mark.id } }).catch(() => undefined)
    if (res.skipped) { result.skipped += 1; result.note = 'Email is not set up'; break }
    result.failed += 1
  }
  return result
}

// For the customer's statement: whether reminders are on for them, the last one, and what today's run would do.
export async function reminderStatusFor(userId: string, now = new Date()) {
  const [settings, account, user, last, autos] = await Promise.all([
    readReminderSettings(),
    db.customerAccount.findUnique({ where: { userId }, select: { remindersOff: true, termsDays: true } }),
    db.user.findUnique({ where: { id: userId }, select: { email: true } }),
    db.auditLog.findFirst({ where: { action: 'receivables.reminder_sent', entityId: userId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, metadataJson: true } }),
    db.auditLog.findMany({ where: { action: 'receivables.reminder_sent', entityId: userId, createdAt: { gte: new Date(now.getTime() - 400 * DAY) } }, select: { createdAt: true, metadataJson: true } }),
  ])
  const [entries, invoices] = await Promise.all([
    db.customerAccountEntry.findMany({ where: { userId }, select: { id: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    db.customerInvoice.findMany({ where: { userId }, select: { id: true, number: true, dueOn: true, voidedAt: true } }),
  ])
  const r = openItems(entries as EntryRow[], invoices as InvoiceRow[], termsOf(account?.termsDays ?? 30), now)
  const isAuto = (m: string | null) => { try { return JSON.parse(m || '{}').auto === true } catch { return false } }
  const verdict = reminderDue({
    overdueDays: r.maxOverdueDays, lastReminderAt: last?.createdAt ?? null,
    autoSinceOldestDue: r.oldestDue ? autos.filter(a => isAuto(a.metadataJson) && a.createdAt >= new Date(r.oldestDue!)).length : 0,
    remindersOff: account?.remindersOff ?? false, hasEmail: realEmail(user?.email),
  }, settings, now)
  return { settingsOn: settings.on, off: account?.remindersOff ?? false, last: last ? { at: last.createdAt.toISOString(), auto: isAuto(last.metadataJson) } : null, next: verdict.due ? 'In the next daily run' : verdict.why }
}
