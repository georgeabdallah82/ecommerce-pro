// Customer receivables, the arithmetic (docs/erp-receivables-2026-12.md). Client-safe: no database.
//
// What a customer owes is the sum of their account entries (lib/pos-accounts.ts). Here that sum is split into the
// charges still open, each with its due date, so the shop sees what is overdue and by how long:
// - a charge (a sale on account, an invoice, a correction upwards) is due on its invoice's due date, or its date plus
//   the customer's payment terms;
// - money off the account (a payment, a return, a write-off, a correction downwards) pays the oldest charges first (a payment made from an invoice's link pays that invoice first);
// - an invoice that was voided and the entry that voided it cancel each other out and pay nothing else.

import { userError } from '@/lib/user-error'
import { whatsappDigits } from '@/lib/links'

export const DAY = 86_400_000
export const MAX_TERMS_DAYS = 365
export const MAX_INVOICE_TOTAL = 100_000_000 // $1,000,000
export const ADMIN_PAYMENT_METHODS = ['CASH', 'CARD', 'BANK_TRANSFER'] as const

export type EntryRow = { id: string; type: string; amount: number; createdAt: Date | string; invoiceId?: string | null; orderId?: string | null }
export type InvoiceRow = { id: string; number: string; dueOn: Date | string; voidedAt: Date | string | null }

export type OpenItem = { entryId: string; at: string; dueOn: string; amount: number; open: number; overdueDays: number; invoiceId: string | null; invoiceNumber: string | null; orderId: string | null }
export type Buckets = { current: number; d30: number; d60: number; d90: number; over90: number }

export const utcDay = (d: Date | string | number) => { const t = new Date(d); return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) }

export function termsOf(value: unknown) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= MAX_TERMS_DAYS ? n : 30
}

// Due date of a charge with no invoice: its day plus the terms.
export const dueFrom = (at: Date | string, termsDays: number) => new Date(utcDay(at) + termsOf(termsDays) * DAY)

// Whole days a due date is past today (0 = due today or not yet due).
export const daysOverdue = (dueOn: Date | string, now = new Date()) => Math.max(0, Math.floor((utcDay(now) - utcDay(dueOn)) / DAY))

export function openItems(entries: EntryRow[], invoices: InvoiceRow[], termsDays: number, now = new Date()) {
  const byId = new Map(invoices.map(i => [i.id, i]))
  const voided = new Set(invoices.filter(i => i.voidedAt).map(i => i.id))
  // A voided invoice's charge and the entry voiding it cancel out, so both are left out. A payment is never left out.
  const ordered = [...entries]
    .filter(e => !(e.invoiceId && voided.has(e.invoiceId) && e.type !== 'PAYMENT'))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id))
  const open: OpenItem[] = []
  let credit = 0
  for (const e of ordered) {
    if (e.amount > 0) {
      const inv = e.invoiceId ? byId.get(e.invoiceId) : undefined
      const due = inv ? new Date(inv.dueOn) : dueFrom(e.createdAt, termsDays)
      let left = e.amount
      if (credit > 0) { const used = Math.min(credit, left); credit -= used; left -= used }
      open.push({ entryId: e.id, at: new Date(e.createdAt).toISOString(), dueOn: due.toISOString(), amount: e.amount, open: left, overdueDays: 0, invoiceId: inv?.id ?? null, invoiceNumber: inv?.number ?? null, orderId: e.orderId ?? null })
    } else if (e.amount < 0) {
      let pay = -e.amount
      // A payment for one invoice (paid from its link, or a transfer receipt) and a credit note go to that invoice
      // first; the rest, oldest first.
      const target = (e.type === 'PAYMENT' || e.type === 'CREDIT_NOTE') && e.invoiceId ? open.find(i => i.invoiceId === e.invoiceId && i.open > 0) : undefined
      if (target) { const used = Math.min(pay, target.open); target.open -= used; pay -= used }
      for (const item of open) {
        if (!pay) break
        if (!item.open) continue
        const used = Math.min(pay, item.open); item.open -= used; pay -= used
      }
      credit += pay
    }
  }
  const buckets: Buckets = { current: 0, d30: 0, d60: 0, d90: 0, over90: 0 }
  let oldestDue: string | null = null
  for (const item of open) {
    if (!item.open) continue
    item.overdueDays = daysOverdue(item.dueOn, now)
    const d = item.overdueDays
    if (d === 0) buckets.current += item.open
    else if (d <= 30) buckets.d30 += item.open
    else if (d <= 60) buckets.d60 += item.open
    else if (d <= 90) buckets.d90 += item.open
    else buckets.over90 += item.open
    if (d > 0 && (!oldestDue || item.dueOn < oldestDue)) oldestDue = item.dueOn
  }
  const owed = open.reduce((n, i) => n + i.open, 0)
  const overdue = owed - buckets.current
  return { items: open.filter(i => i.open > 0), allItems: open, buckets, owed, overdue, credit, oldestDue, maxOverdueDays: oldestDue ? daysOverdue(oldestDue, now) : 0 }
}

export const sumBuckets = (rows: Buckets[]) => rows.reduce((t, b) => ({ current: t.current + b.current, d30: t.d30 + b.d30, d60: t.d60 + b.d60, d90: t.d90 + b.d90, over90: t.over90 + b.over90 }), { current: 0, d30: 0, d60: 0, d90: 0, over90: 0 })

const usd = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// The reminder a customer gets (email, or a WhatsApp message the staff member sends from their own phone). Plain,
// polite, with the numbers.
export function reminderLines(p: { name: string; shop: string; currency: string; owed: number; overdue: number; oldestDue: string | null }) {
  const first = p.name.trim().split(/\s+/)[0] || 'there'
  const lines = [`Hello ${first},`, `This is a friendly reminder from ${p.shop}: your account balance is ${usd(p.owed, p.currency)}.`]
  if (p.overdue > 0) lines.push(`${usd(p.overdue, p.currency)} of it is past due${p.oldestDue ? ` (the oldest since ${p.oldestDue.slice(0, 10)})` : ''}.`)
  lines.push('You can pay at the shop, or reply to this message to arrange a bank transfer. Thank you!')
  return lines
}

// A wa.me link with the message, the number made international by the store's country (lib/links.ts).
export function whatsappLink(phone: string | null | undefined, text: string, country: string = 'lebanon') {
  const digits = whatsappDigits(phone, country)
  if (digits.length < 8 || digits.length > 15) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

// VAT added to an invoice's (or quote's, or repeat invoice's) lines (docs/vat-summary-2026-12.md). percent as typed:
// empty is none; 0 to 50 with up to two decimals (11 = 11%). The amount is rounded to the cent.
export function vatFor(subtotal: number, percent: unknown): { vatBps: number; vatAmount: number } {
  const raw = percent === null || percent === undefined ? '' : String(percent).trim()
  if (!raw) return { vatBps: 0, vatAmount: 0 }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > 50 || Math.round(n * 100) !== Math.round(n * 1e6) / 1e4) throw userError('VAT must be a percentage from 0 to 50, like 11.', 400)
  const vatBps = Math.round(n * 100)
  return { vatBps, vatAmount: Math.round(subtotal * vatBps / 10000) }
}
export const vatLabel = (bps: number) => `${(bps / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`
