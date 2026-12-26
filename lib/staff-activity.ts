import { db } from '@/lib/prisma'
import { startOfStoreDay } from '@/lib/store-day'

// Home > Staff activity: what each person did on one day, read from the activity log (AuditLog) and staff time
// (TimeEntry). Order steps come from "order.updated" entries (their status before and after), notes from
// "order.note_added".

export type StaffDay = {
  people: Array<{
    id: string; name: string; role: string; clockedInAt: string | null; onShift: boolean
    counts: { confirmed: number; prepared: number; sentOut: number; delivered: number; notes: number; other: number }
    latest: Array<{ at: string; text: string; href: string | null }>
  }>
  totals: { confirmed: number; prepared: number; sentOut: number; delivered: number }
  deliveredSameDayLastWeek: number
  onShift: number
  staffCount: number
}

const STEP: Record<string, 'confirmed' | 'prepared' | 'sentOut' | 'delivered'> = { CONFIRMED: 'confirmed', PROCESSING: 'prepared', SHIPPED: 'sentOut', DELIVERED: 'delivered' }
const STEP_WORD: Record<string, string> = { confirmed: 'Confirmed', prepared: 'Started preparing', sentOut: 'Sent out', delivered: 'Delivered' }

function meta(json: string | null): Record<string, unknown> {
  try { return JSON.parse(json || '{}') || {} } catch { return {} }
}

// One line in plain words for an activity entry; the order number when it is about an order.
export function activityLine(action: string, entity: string, metadata: Record<string, unknown>, orderNumber?: string | null) {
  const ref = orderNumber ? ` #${orderNumber}` : ''
  if (action === 'order.updated' && metadata.statusChanged && typeof metadata.to === 'string' && STEP[metadata.to]) return `${STEP_WORD[STEP[metadata.to]]}${ref}`
  if (action === 'order.updated' && metadata.to === 'CANCELLED') return `Cancelled${ref}`
  if (action === 'order.updated' && metadata.paymentChanged && metadata.paymentTo === 'PAID') return `Marked paid${ref}`
  if (action === 'order.note_added') return `Note on${ref || ' an order'}`
  if (action === 'order.whatsapp_outcome') return `Recorded the customer's answer on${ref || ' an order'}`
  if (action === 'staff_time.clock_in') return 'Clocked in'
  if (action === 'staff_time.clock_out') return 'Clocked out'
  const words = action.replace(/[._]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : `Changed ${entity.toLowerCase()}`
}

export async function staffDay(timezone: string, which: 'today' | 'yesterday', now = new Date()): Promise<StaffDay> {
  const today = startOfStoreDay(now, timezone)
  const from = which === 'today' ? today : startOfStoreDay(new Date(today.getTime() - 12 * 3_600_000), timezone)
  const to = which === 'today' ? now : today
  const weekFrom = new Date(from.getTime() - 7 * 86_400_000), weekTo = new Date(to.getTime() - 7 * 86_400_000)
  const [staff, logs, stints, lastWeek] = await Promise.all([
    db.user.findMany({ where: { role: { not: 'CUSTOMER' }, isActive: true }, select: { id: true, name: true, email: true, role: true } }),
    db.auditLog.findMany({ where: { createdAt: { gte: from, lt: to }, actorId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 3000, select: { actorId: true, action: true, entity: true, entityId: true, metadataJson: true, createdAt: true } }),
    db.timeEntry.findMany({ where: { OR: [{ clockIn: { gte: from, lt: to } }, { clockOut: null }] }, orderBy: { clockIn: 'asc' }, select: { userId: true, clockIn: true, clockOut: true } }),
    db.auditLog.findMany({ where: { createdAt: { gte: weekFrom, lt: weekTo }, action: 'order.updated' }, select: { metadataJson: true }, take: 3000 }),
  ])
  const orderIds = [...new Set(logs.filter(l => l.entity === 'Order' && l.entityId).map(l => l.entityId as string))]
  const orders = orderIds.length ? await db.order.findMany({ where: { id: { in: orderIds.slice(0, 1000) } }, select: { id: true, orderNumber: true } }) : []
  const numberOf = new Map(orders.map(o => [o.id, String(o.orderNumber)]))
  const everyone = staff.map(u => {
    const mine = logs.filter(l => l.actorId === u.id)
    const counts = { confirmed: 0, prepared: 0, sentOut: 0, delivered: 0, notes: 0, other: 0 }
    for (const l of mine) {
      const m = meta(l.metadataJson)
      const step = l.action === 'order.updated' && m.statusChanged && typeof m.to === 'string' ? STEP[m.to] : undefined
      if (step) counts[step]++
      else if (l.action === 'order.note_added') counts.notes++
      else if (!l.action.startsWith('staff_time.')) counts.other++
    }
    const myStints = stints.filter(s => s.userId === u.id)
    const first = myStints[0]
    return {
      id: u.id, name: u.name || u.email || 'Staff', role: u.role.charAt(0) + u.role.slice(1).toLowerCase().replace(/_/g, ' '),
      clockedInAt: first ? first.clockIn.toISOString() : null,
      onShift: myStints.some(s => !s.clockOut),
      counts,
      latest: mine.slice(0, 6).map(l => ({ at: l.createdAt.toISOString(), text: activityLine(l.action, l.entity, meta(l.metadataJson), l.entity === 'Order' && l.entityId ? numberOf.get(l.entityId) : null), href: l.entity === 'Order' && l.entityId ? `/admin/orders/${l.entityId}` : null })),
    }
  }).filter(p => p.latest.length || p.clockedInAt)
    .sort((a, b) => (b.latest.length ? 1 : 0) - (a.latest.length ? 1 : 0) || Object.values(b.counts).reduce((x, y) => x + y, 0) - Object.values(a.counts).reduce((x, y) => x + y, 0))
  // The busiest 24 get a card each; the totals count everyone (all entries stay in the activity log).
  const people = everyone.slice(0, 24)
  const totals = everyone.reduce((t, p) => ({ confirmed: t.confirmed + p.counts.confirmed, prepared: t.prepared + p.counts.prepared, sentOut: t.sentOut + p.counts.sentOut, delivered: t.delivered + p.counts.delivered }), { confirmed: 0, prepared: 0, sentOut: 0, delivered: 0 })
  const deliveredSameDayLastWeek = lastWeek.filter(l => { const m = meta(l.metadataJson); return m.statusChanged && m.to === 'DELIVERED' }).length
  return { people, totals, deliveredSameDayLastWeek, onShift: new Set(stints.filter(s => !s.clockOut).map(s => s.userId)).size, staffCount: staff.length }
}
