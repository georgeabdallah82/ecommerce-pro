import { db } from '@/lib/prisma'
import { money } from '@/lib/config'
import { statusInfo } from '@/lib/order-flow'

// One timeline per record (docs/admin-record-timeline-2026-12.md): everything that happened to an order, a customer or
// a supplier, newest first, with who did it where the shop knows. Built from records the shop already keeps (the
// activity log, order history, payments, notes, emails, orders, purchase orders); nothing new is stored.

export type TimelineKind = 'status' | 'payment' | 'email' | 'note' | 'change' | 'order' | 'money' | 'account'
export type TimelineEntry = { id: string; at: string; kind: TimelineKind; title: string; detail?: string; who?: string; href?: string }

const LIMIT = 120
type Meta = Record<string, unknown>
const meta = (json: string | null | undefined): Meta => { try { const v = JSON.parse(json || '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} } }
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const cents = (v: unknown, currency: unknown) => (typeof v === 'number' ? money(Math.abs(v), str(currency) || undefined) : '')
const humanize = (action: string) => { const t = action.replace(/[._]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1) }

// Plain words for the activity-log actions these pages show. Anything else reads as its name ("Order whatsapp outcome").
export function describeAudit(action: string, m: Meta): { kind: TimelineKind; title: string; detail?: string } {
  switch (action) {
    case 'order.created': return { kind: 'order', title: 'Order placed' }
    case 'order.created_manual': return { kind: 'order', title: 'Order created by staff' }
    case 'order.updated': {
      if (m.statusChanged && m.to) return { kind: 'status', title: `Marked ${statusInfo(str(m.to)).label.toLowerCase()}`, detail: m.from ? `Was ${statusInfo(str(m.from)).label.toLowerCase()}` : undefined }
      if (m.paymentChanged && m.paymentTo) return { kind: 'payment', title: `Payment marked ${str(m.paymentTo).toLowerCase().replace(/_/g, ' ')}` }
      const fields = Array.isArray(m.detailsEdited) ? (m.detailsEdited as unknown[]).map(str).filter(Boolean) : []
      return { kind: 'change', title: 'Order details edited', detail: fields.length ? fields.join(', ') : undefined }
    }
    case 'order.refunded': return { kind: 'payment', title: 'Refund issued', detail: cents(m.amount, m.currency) || undefined }
    case 'order.refund_pending': return { kind: 'payment', title: 'Refund started', detail: cents(m.amount, m.currency) || undefined }
    case 'order.refund_failed': return { kind: 'payment', title: 'Refund failed' }
    case 'order.returned': return { kind: 'status', title: 'Parcel came back' }
    case 'order.payment_proof_uploaded': return { kind: 'payment', title: 'Customer sent a transfer receipt' }
    case 'order.delivered_by_driver': return { kind: 'status', title: 'Delivered (by the driver)' }
    case 'order.driver_problem': return { kind: 'status', title: 'Driver reported a problem', detail: str(m.problem) || str(m.reason) || undefined }
    case 'order.whatsapp_outcome': return { kind: 'change', title: 'WhatsApp confirmation', detail: str(m.outcome) || undefined }
    case 'order_edit.committed': return { kind: 'change', title: 'Order items changed' }
    case 'customer.updated': return { kind: 'account', title: 'Customer details edited', detail: Array.isArray(m.fields) ? (m.fields as unknown[]).map(str).join(', ') : undefined }
    case 'customer_tag.added': return { kind: 'account', title: `Tagged "${str(m.tag)}"` }
    case 'customer_tag.removed': return { kind: 'account', title: `Tag "${str(m.tag)}" removed` }
    case 'customer_wallet.adjusted': return { kind: 'money', title: 'Store credit adjusted', detail: [cents(m.amount, m.currency), str(m.reason)].filter(Boolean).join(' · ') || undefined }
    case 'customer_coins.adjusted': return { kind: 'money', title: 'Reward coins adjusted', detail: str(m.amount) || undefined }
    case 'receivables.invoice_created': return { kind: 'money', title: `Invoice ${str(m.number)} issued`, detail: cents(m.total, m.currency) || undefined }
    case 'receivables.invoice_voided': return { kind: 'money', title: `Invoice ${str(m.number)} voided` }
    case 'receivables.payment_recorded': return { kind: 'payment', title: 'Payment received on account', detail: cents(m.amount, m.currency) || undefined }
    case 'receivables.reminder_sent': return { kind: 'email', title: 'Payment reminder emailed' }
    case 'receivables.reminder_whatsapp': return { kind: 'email', title: 'Payment reminder sent on WhatsApp' }
    case 'receivables.written_off': return { kind: 'money', title: 'Balance written off', detail: cents(m.amount, m.currency) || undefined }
    case 'receivables.terms_set': return { kind: 'account', title: 'Payment terms changed' }
    case 'payables.bill_created': return { kind: 'money', title: `Bill ${str(m.number)} recorded`, detail: [cents(m.total, m.currency), m.purchaseOrder ? `from purchase order ${str(m.purchaseOrder)}` : ''].filter(Boolean).join(' · ') || undefined }
    case 'payables.bill_voided': return { kind: 'money', title: `Bill ${str(m.number)} voided`, detail: str(m.reason) || undefined }
    case 'payables.payment_recorded': return { kind: 'payment', title: `Paid ${cents(m.amount, m.currency)}`.trim(), detail: str(m.method).toLowerCase().replace(/_/g, ' ') || undefined }
    case 'payables.payment_voided': return { kind: 'payment', title: `Payment ${str(m.number)} voided`, detail: str(m.reason) || undefined }
    default: return { kind: 'change', title: humanize(action) }
  }
}

async function names(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))]
  if (!unique.length) return new Map<string, string>()
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, email: true } })
  return new Map(users.map(u => [u.id, u.name || u.email]))
}

// Prisma's `contains` is a LIKE where a backslash escapes the next character, and JSON writes a quote in a name as \".
const likeLiteral = (text: string) => text.replace(/\\/g, '\\\\')

const sortCap = (list: TimelineEntry[]) => list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, LIMIT)

export async function orderTimeline(orderId: string): Promise<TimelineEntry[] | null> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, orderNumber: true, email: true, currency: true, createdAt: true } })
  if (!order) return null
  const [events, logs, payments, notes, emails] = await Promise.all([
    db.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    db.auditLog.findMany({ where: { entity: 'Order', entityId: orderId }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    db.paymentTransaction.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    db.orderNote.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    order.email ? db.emailLog.findMany({ where: { to: order.email, subject: { contains: order.orderNumber } }, orderBy: { createdAt: 'desc' }, take: 40 }) : Promise.resolve([]),
  ])
  const who = await names([...logs.map(l => l.actorId), ...notes.map(n => n.userId)])
  const out: TimelineEntry[] = []
  // A status change is in the order's history and in the activity log: shown once, with who made it.
  const statusLogs = logs.filter(l => l.action === 'order.updated' && meta(l.metadataJson).statusChanged)
  const used = new Set<string>()
  for (const e of events) {
    const match = statusLogs.find(l => !used.has(l.id) && str(meta(l.metadataJson).to) === e.status && Math.abs(l.createdAt.getTime() - e.createdAt.getTime()) < 15_000)
    if (match) used.add(match.id)
    out.push({ id: `e-${e.id}`, at: e.createdAt.toISOString(), kind: 'status', title: statusInfo(e.status).label, detail: e.message || undefined, who: match?.actorId ? who.get(match.actorId) : undefined })
  }
  for (const l of logs) {
    if (used.has(l.id) || l.action === 'order.note_added') continue
    const m = meta(l.metadataJson)
    const d = describeAudit(l.action, m)
    out.push({ id: `a-${l.id}`, at: l.createdAt.toISOString(), ...d, who: l.actorId ? who.get(l.actorId) : undefined })
  }
  for (const p of payments) out.push({ id: `p-${p.id}`, at: p.createdAt.toISOString(), kind: 'payment', title: `${money(p.amount, order.currency)} ${p.status.replace(/_/g, ' ')}`, detail: p.provider })
  for (const n of notes) out.push({ id: `n-${n.id}`, at: n.createdAt.toISOString(), kind: 'note', title: 'Note', detail: n.body, who: who.get(n.userId) })
  for (const e of emails) out.push({ id: `m-${e.id}`, at: e.createdAt.toISOString(), kind: 'email', title: `Email: ${e.subject}`, detail: e.status === 'sent' ? undefined : e.status })
  return sortCap(out)
}

export async function customerTimeline(userId: string): Promise<TimelineEntry[] | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, createdAt: true, role: true } })
  if (!user || user.role !== 'CUSTOMER') return null
  const [orders, logs, money_, emails, reviews] = await Promise.all([
    db.order.findMany({ where: { userId }, select: { id: true, orderNumber: true, grandTotal: true, currency: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 60 }),
    db.auditLog.findMany({ where: { entity: 'User', entityId: userId }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    // Invoices and payments on account name the customer inside the log entry.
    db.auditLog.findMany({ where: { action: { startsWith: 'receivables.' }, metadataJson: { contains: `"userId":${JSON.stringify(userId)}` } }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    db.emailLog.findMany({ where: { to: user.email }, orderBy: { createdAt: 'desc' }, take: 40 }),
    db.review.findMany({ where: { userId }, select: { id: true, rating: true, createdAt: true, product: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 30 }),
  ])
  const all = [...logs, ...money_.filter(l => !logs.some(x => x.id === l.id))]
  const who = await names(all.map(l => l.actorId))
  const out: TimelineEntry[] = [{ id: 'joined', at: user.createdAt.toISOString(), kind: 'account', title: 'Account created' }]
  for (const o of orders) out.push({ id: `o-${o.id}`, at: o.createdAt.toISOString(), kind: 'order', title: `Order #${o.orderNumber}`, detail: `${money(o.grandTotal, o.currency)} · ${statusInfo(o.status).label}`, href: `/admin/orders/${o.id}` })
  for (const l of all) out.push({ id: `a-${l.id}`, at: l.createdAt.toISOString(), ...describeAudit(l.action, meta(l.metadataJson)), who: l.actorId && l.actorId !== userId ? who.get(l.actorId) : undefined })
  for (const e of emails) out.push({ id: `m-${e.id}`, at: e.createdAt.toISOString(), kind: 'email', title: `Email: ${e.subject}`, detail: e.status === 'sent' ? undefined : e.status })
  for (const r of reviews) out.push({ id: `r-${r.id}`, at: r.createdAt.toISOString(), kind: 'note', title: `Reviewed ${r.product.name}`, detail: `${r.rating} of 5` })
  return sortCap(out)
}

export async function supplierTimeline(name: string): Promise<TimelineEntry[]> {
  const clean = name.trim().slice(0, 80)
  if (!clean) return []
  const [logs, orders] = await Promise.all([
    db.auditLog.findMany({ where: { action: { startsWith: 'payables.' }, metadataJson: { contains: likeLiteral(`"supplier":${JSON.stringify(clean)}`) } }, orderBy: { createdAt: 'desc' }, take: LIMIT }),
    db.purchaseOrder.findMany({ where: { supplierName: clean }, select: { id: true, number: true, status: true, createdAt: true, totalCost: true, currency: true }, orderBy: { createdAt: 'desc' }, take: 60 }),
  ])
  const who = await names(logs.map(l => l.actorId))
  const out: TimelineEntry[] = []
  for (const l of logs) out.push({ id: `a-${l.id}`, at: l.createdAt.toISOString(), ...describeAudit(l.action, meta(l.metadataJson)), who: l.actorId ? who.get(l.actorId) : undefined })
  for (const p of orders) out.push({ id: `po-${p.id}`, at: p.createdAt.toISOString(), kind: 'order', title: `Purchase order ${p.number}`, detail: `${money(p.totalCost, p.currency)} · ${p.status.toLowerCase().replace(/_/g, ' ')}`, href: `/admin/purchase-orders/${p.id}` })
  return sortCap(out)
}
