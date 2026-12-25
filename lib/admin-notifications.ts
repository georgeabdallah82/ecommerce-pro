import { OrderStatus } from '@prisma/client'
import { db } from '@/lib/prisma'
import { loadPayables } from '@/lib/payables-server'
import { allocateAll } from '@/lib/payables'
import type { Permission } from '@/lib/permissions'

// The notifications center (docs/admin-notifications-2026-12.md): what is waiting for someone, worked out from the
// shop's own records each time, so it is never out of step with them. Each notice is behind the permission of the page
// it opens. A notice is "new" for a person until they open it or mark everything read; it becomes new again when
// something newer joins it (a new order, a new review...), because `at` is the newest one's time.

export type Notice = { key: string; count: number; text: string; href: string; at: string; tone?: 'warn' | 'danger' }
type Can = (p: Permission) => boolean

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
async function safe<T>(fn: () => Promise<T>): Promise<T | null> { try { return await fn() } catch (e) { console.error('[notifications] could not load a notice', e); return null } }
const iso = (d: Date | null | undefined) => (d ? new Date(d) : new Date(0)).toISOString()

export async function loadNotices(can: Can, me: string, now = new Date()): Promise<Notice[]> {
  const jobs: Promise<Notice | null>[] = []
  const add = (perm: Permission | Permission[], fn: () => Promise<Notice | null>) => {
    if ((Array.isArray(perm) ? perm : [perm]).every(p => can(p))) jobs.push(safe(fn).then(n => n && n.count > 0 ? n : null))
  }

  add('orders.view', async () => {
    const r = await db.order.aggregate({ where: { status: OrderStatus.PENDING }, _count: true, _max: { createdAt: true } })
    return { key: 'orders.pending', count: r._count, text: `${plural(r._count, 'new order')} to confirm`, href: '/admin/orders?view=action', at: iso(r._max.createdAt), tone: 'warn' }
  })
  // Approvals a second person must decide: never your own request.
  add('approvals.decide', async () => {
    const r = await db.approvalRequest.aggregate({ where: { status: 'PENDING', requestedById: { not: me } }, _count: true, _max: { createdAt: true } })
    return { key: 'approvals.pending', count: r._count, text: `${plural(r._count, 'approval')} waiting for your decision`, href: '/admin/approvals', at: iso(r._max.createdAt), tone: 'warn' }
  })
  add('returns.view', async () => {
    const r = await db.returnRequest.aggregate({ where: { status: 'REQUESTED' }, _count: true, _max: { createdAt: true } })
    return { key: 'returns.requested', count: r._count, text: `${plural(r._count, 'return request')} to look at`, href: '/admin/returns', at: iso(r._max.createdAt) }
  })
  // Low stock: "new" when stock moved on one of the low items since you last looked.
  add('inventory.view', async () => {
    const [r] = await db.$queryRaw<{ count: number; at: Date | null }[]>`
      SELECT COUNT(*)::int AS count, MAX(m.at) AS at FROM "InventoryItem" i
      LEFT JOIN LATERAL (SELECT MAX(mv."createdAt") AS at FROM "InventoryMovement" mv WHERE mv."inventoryId" = i.id) m ON true
      WHERE i.quantity - i.reserved <= i."lowStockThreshold"`
    const count = Number(r?.count ?? 0)
    return { key: 'stock.low', count, text: `${plural(count, 'item')} low on stock`, href: '/admin/inventory?stock=LOW', at: iso(r?.at), tone: 'warn' }
  })
  add('receivables.view', async () => {
    const r = await db.invoicePaymentProof.aggregate({ where: { status: 'waiting' }, _count: true, _max: { createdAt: true } })
    return { key: 'receivables.proofs', count: r._count, text: `${plural(r._count, 'transfer receipt')} to check`, href: '/admin/receivables', at: iso(r._max.createdAt), tone: 'warn' }
  })
  // Overdue supplier bills: "new" when another bill passes its due date.
  add('payables.view', async () => {
    const p = await loadPayables()
    const { bills } = allocateAll(p.bills, p.payments, now)
    const late = p.bills.filter(b => { const st = bills.get(b.id); return st && st.open > 0 && st.daysOverdue > 0 })
    const at = late.reduce((max, b) => Math.max(max, new Date(b.dueOn).getTime()), 0)
    return { key: 'payables.overdue', count: late.length, text: `${plural(late.length, 'supplier bill')} overdue`, href: '/admin/payables?tab=bills&bills=overdue', at: iso(at ? new Date(at) : null), tone: 'danger' }
  })
  add('customers.view', async () => {
    const r = await db.wholesaleInquiry.aggregate({ where: { status: 'NEW' }, _count: true, _max: { createdAt: true } })
    return { key: 'wholesale.new', count: r._count, text: `${plural(r._count, 'new wholesale inquiry', 'new wholesale inquiries')} to answer`, href: '/admin/wholesale', at: iso(r._max.createdAt) }
  })
  add('reviews.view', async () => {
    const r = await db.review.aggregate({ where: { approved: false }, _count: true, _max: { createdAt: true } })
    return { key: 'reviews.pending', count: r._count, text: `${plural(r._count, 'review')} to approve`, href: '/admin/reviews?tab=pending', at: iso(r._max.createdAt) }
  })
  add('reviews.view', async () => {
    const r = await db.productQuestion.aggregate({ where: { answeredAt: null }, _count: true, _max: { createdAt: true } })
    return { key: 'questions.open', count: r._count, text: `${plural(r._count, 'customer question')} to answer`, href: '/admin/questions', at: iso(r._max.createdAt) }
  })

  return (await Promise.all(jobs)).filter((n): n is Notice => !!n).sort((a, b) => b.at.localeCompare(a.at))
}

// When this person last read each notice (key -> ISO time), kept on their account.
export const noticesSeenKey = (userId: string) => `admin.noticesSeen:${userId}`
const KEY_RE = /^[a-z]+\.[a-z]+$/

export function parseSeen(value: unknown): Record<string, string> {
  let raw: unknown = value
  if (typeof value === 'string') { try { raw = JSON.parse(value) } catch { return {} } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 50)) {
    if (KEY_RE.test(k) && typeof v === 'string' && !Number.isNaN(Date.parse(v))) out[k] = new Date(v).toISOString()
  }
  return out
}

export const isUnread = (n: Notice, seen: Record<string, string>) => !seen[n.key] || n.at > seen[n.key]

// Marks notices read now: the ones named, or every one shown.
export function markSeen(seen: Record<string, string>, keys: string[], now = new Date()): Record<string, string> {
  const next = { ...seen }
  for (const k of keys) if (KEY_RE.test(k)) next[k] = now.toISOString()
  return next
}
