import { db } from '@/lib/prisma'
import { getPaymentProvider } from '@/lib/payments'
import { getPublicPaymentMethods } from '@/lib/payment-methods-public'
import { userError } from '@/lib/user-error'
import { openItems, termsOf, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { sendCustomerReminderEmail } from '@/lib/email'
import { invoiceLink, linkState } from '@/lib/invoice-access'
import { lbpOf, lbpText } from '@/lib/lbp-invoice'

// Monthly statements by email (docs/monthly-statements-2026-12.md). Off until the owner turns them on in Customer
// accounts. From the chosen day of each month, the morning run (app/api/internal/daily) emails every customer who owes
// something their statement: what they owe, what is overdue, each open invoice or sale with its due date and, while
// its private link is on, a link to view and pay it.
// - Once a month per customer: the month is taken in the activity log before the email goes, so overlapping runs send
//   one; an email that fails gives it back, and the next morning tries again (until the month ends).
// - Never to a customer with statements off, nothing owed, or no real email address.
// - At most STATEMENTS_PER_RUN a morning; the rest go the following mornings of the same month.

export const STATEMENT_SETTINGS_KEY = 'receivables.monthlyStatements'
export type StatementSettings = { on: boolean; day: number }
export const DEFAULT_STATEMENT_SETTINGS: StatementSettings = { on: false, day: 1 }
export const STATEMENTS_PER_RUN = 50
const SENT = 'receivables.statement_sent'

export function parseStatementSettings(raw: string | null | undefined): StatementSettings {
  try {
    const v = JSON.parse(raw || '{}') as Record<string, unknown>
    const day = Number(v.day)
    return { on: v.on === true, day: Number.isInteger(day) && day >= 1 && day <= 28 ? day : 1 }
  } catch { return { ...DEFAULT_STATEMENT_SETTINGS } }
}

export const monthKey = (now: Date) => now.toISOString().slice(0, 7)
const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
const monthName = (now: Date) => now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// Whether this morning's run sends statements: on, and the chosen day of this month has come.
export function statementsDue(s: StatementSettings, now: Date) {
  if (!s.on) return { due: false, why: 'Monthly statements are off' }
  if (now.getUTCDate() < s.day) return { due: false, why: `They go from the ${ordinal(s.day)} of the month` }
  return { due: true, why: 'Due' }
}
export const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

export async function readStatementSettings() {
  return parseStatementSettings((await db.setting.findUnique({ where: { key: STATEMENT_SETTINGS_KEY } }))?.value)
}

export async function saveStatementSettings(actor: { id: string }, input: Record<string, unknown>) {
  const day = Number(input.day)
  if (!Number.isInteger(day) || day < 1 || day > 28) throw userError('The day is a whole number from 1 to 28, so every month has it.', 400)
  const next: StatementSettings = { on: input.on === true, day }
  const value = JSON.stringify(next)
  await db.setting.upsert({ where: { key: STATEMENT_SETTINGS_KEY }, create: { key: STATEMENT_SETTINGS_KEY, value }, update: { value } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.statement_settings', entity: 'Setting', entityId: STATEMENT_SETTINGS_KEY, metadataJson: value } })
  return next
}

export async function setCustomerStatementsOff(actor: { id: string }, userId: unknown, off: unknown) {
  const id = String(userId ?? '').slice(0, 64)
  const user = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw userError('That customer account is not available.', 404)
  const statementsOff = off === true
  await db.customerAccount.upsert({ where: { userId: user.id }, create: { userId: user.id, statementsOff, updatedById: actor.id }, update: { statementsOff, updatedById: actor.id } })
  await db.auditLog.create({ data: { actorId: actor.id, action: 'receivables.statements_switched', entity: 'User', entityId: user.id, metadataJson: JSON.stringify({ off: statementsOff }) } })
  return { statementsOff }
}

const realEmail = (e: string | null | undefined) => !!e && e.includes('@') && !/@phone\.invalid$/i.test(e)
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const nice = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

type StatementItem = { label: string; at: string; dueOn: string; open: number; overdueDays: number; link: string | null; lbp: string | null }
// The email's lines (tested): a greeting, the totals, one line per open item, credit, and how to pay.
// payLink: the account page, where they can pay all of it at once (docs/balance-payment-2026-12.md).
export function statementLines(p: { name: string; shop: string; currency: string; month: string; owed: number; overdue: number; credit: number; items: StatementItem[]; payLink?: string | null }) {
  return [
    `Hello${p.name ? ` ${p.name}` : ''},`,
    `Here is your statement from ${p.shop} for ${p.month}.`,
    `You owe ${money(p.owed, p.currency)}${p.overdue > 0 ? `, of which ${money(p.overdue, p.currency)} is overdue` : ', none of it overdue yet'}.`,
    ...(p.payLink && p.owed > 0 ? [`Pay all of it, ${money(p.owed, p.currency)}, in one go from your account (sign in first): ${p.payLink}`] : []),
    ...p.items.map(i => `${i.label} (${nice(i.at)}): ${money(i.open, p.currency)}${i.lbp ? ` (${i.lbp})` : ''} ${i.overdueDays > 0 ? `was due on ${nice(i.dueOn)}, ${i.overdueDays} day${i.overdueDays === 1 ? '' : 's'} ago` : `due by ${nice(i.dueOn)}`}.${i.link ? ` View and pay it here: ${i.link}` : ''}`),
    ...(p.credit > 0 ? [`You also have ${money(p.credit, p.currency)} in credit with us, which your next purchases use.`] : []),
    'If you have already paid, thank you, and please ignore this email. Questions about your account? Just reply.',
  ]
}

// The morning run. site: the store's public address, for the invoice links. only: these customers alone (tests).
export async function runMonthlyStatements(now: Date, site: string, only?: string[]) {
  const settings = await readStatementSettings()
  const result = { sent: 0, skipped: 0, failed: 0, considered: 0, note: '' }
  const due = statementsDue(settings, now)
  if (!due.due) return { ...result, note: due.why }
  const currency = await getStoreCurrency()
  const key = monthKey(now)
  const charged = await db.customerAccountEntry.groupBy({ by: ['userId'], where: { amount: { gt: 0 }, currency, ...(only ? { userId: { in: only } } : {}) } })
  const ids = charged.map(c => c.userId)
  if (!ids.length) return result
  const [accounts, users, entries, invoices, sentThisMonth] = await Promise.all([
    db.customerAccount.findMany({ where: { userId: { in: ids } }, select: { userId: true, termsDays: true, statementsOff: true } }),
    db.user.findMany({ where: { id: { in: ids }, role: 'CUSTOMER' }, select: { id: true, name: true, email: true } }),
    db.customerAccountEntry.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    db.customerInvoice.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, number: true, dueOn: true, voidedAt: true, lbpRate: true, linkOffAt: true, linkExpiresOn: true, linkVersion: true } }),
    db.auditLog.findMany({ where: { action: SENT, entityId: { in: ids }, createdAt: { gte: monthStart(now) } }, select: { entityId: true } }),
  ])
  const done = new Set(sentThisMonth.map(s => s.entityId))
  // The sales those entries are for (sales on account at the POS), by number.
  const orderIds = [...new Set(entries.map(e => e.orderId).filter((x): x is string => !!x))]
  const orders = orderIds.length ? await db.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true } }) : []
  const shop = (await getStoreIdentity()).name
  // The whole balance can be paid from the account page when a card gateway or transfers are set up.
  const [provider, methods] = await Promise.all([getPaymentProvider().catch(() => null), getPublicPaymentMethods().catch(() => null)])
  const payLink = site && (provider?.name === 'areeba_mpgs' || methods?.bank) ? `${site.replace(/\/$/, '')}/account/invoices#pay-balance` : null
  for (const user of users) {
    if (result.sent >= STATEMENTS_PER_RUN) break
    if (done.has(user.id)) continue
    const account = accounts.find(a => a.userId === user.id)
    if (account?.statementsOff || !realEmail(user.email)) continue
    const mine = invoices.filter(i => i.userId === user.id)
    const r = openItems(entries.filter(e => e.userId === user.id) as EntryRow[], mine as InvoiceRow[], termsOf(account?.termsDays ?? 30), now)
    if (r.owed <= 0) continue
    result.considered += 1
    // The month is taken first: an overlapping run, or a second Worker, sends one statement.
    const mark = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`statement:${user.id}`}))`
      const already = await tx.auditLog.findFirst({ where: { action: SENT, entityId: user.id, createdAt: { gte: monthStart(now) } }, select: { id: true } })
      if (already) return null
      return tx.auditLog.create({ data: { action: SENT, entity: 'User', entityId: user.id, metadataJson: JSON.stringify({ month: key, owed: r.owed, overdue: r.overdue, items: r.items.length }) } })
    })
    if (!mark) { result.skipped += 1; continue }
    const items: StatementItem[] = r.items.map(i => {
      const inv = i.invoiceId ? mine.find(x => x.id === i.invoiceId) : undefined
      const order = !inv && i.orderId ? orders.find(o => o.id === i.orderId) : undefined
      return {
        label: inv ? `Invoice ${inv.number}` : order ? `Sale #${order.orderNumber}` : 'Purchase on account',
        at: i.at, dueOn: i.dueOn, open: i.open, overdueDays: i.overdueDays,
        link: inv && site && linkState(inv, now) === 'on' ? invoiceLink(inv.id, site, inv.linkVersion) : null,
        lbp: inv?.lbpRate ? lbpText(lbpOf(i.open, inv.lbpRate)) : null,
      }
    })
    const lines = statementLines({ name: user.name?.trim() || '', shop, currency, month: monthName(now), owed: r.owed, overdue: r.overdue, credit: r.credit, items, payLink })
    const res = await sendCustomerReminderEmail(user.email, { shop, lines, subject: `Your statement from ${shop}, ${monthName(now)}` }).catch(e => { console.error('[statements] email failed', e); return { sent: false, skipped: false } })
    if (res.sent) { result.sent += 1; continue }
    // Not sent: the month is given back, so tomorrow's run tries again.
    await db.auditLog.delete({ where: { id: mark.id } }).catch(() => undefined)
    if (res.skipped) { result.skipped += 1; result.note = 'Email is not set up'; break }
    result.failed += 1
  }
  return result
}

// For the customer's statement page: whether they get the monthly email, and when it last went.
export async function statementStatusFor(userId: string) {
  const [settings, account, last] = await Promise.all([
    readStatementSettings(),
    db.customerAccount.findUnique({ where: { userId }, select: { statementsOff: true } }),
    db.auditLog.findFirst({ where: { action: SENT, entityId: userId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ])
  return { settingsOn: settings.on, day: settings.day, off: account?.statementsOff ?? false, lastSent: last?.createdAt.toISOString() ?? null }
}
