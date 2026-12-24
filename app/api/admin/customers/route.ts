import { passwordProblem } from '@/lib/password-policy'
import { routeError, authErrorReply } from '@/lib/api-error'
import { hashPassword, requirePermission } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { Role, OrderStatus } from '@prisma/client'
import { deleteCustomerCascade } from '@/lib/customers'
import { dispatchWebhookEvent } from '@/lib/webhooks'
import { sumCustomerSpend } from '@/lib/orders'
import { runInBackground } from '@/lib/background'

export async function GET(req: Request) {
  try {
    await requirePermission('customers.view')
    const params = new URL(req.url).searchParams
    const q = params.get('q')?.trim() || ''
    const status = params.get('status') || 'ALL'
    const tagValue = params.get('tag')?.trim() || ''
    const page = Math.max(1, Number(params.get('page') || 1))
    const pageSize = Math.min(100, Math.max(10, Number(params.get('pageSize') || 25)))
    const searchClause: any = q ? { OR: [
      { name: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
    ] } : {}

    let tagClause: any = {}
    if (tagValue) {
      const tag = await db.customerTag.findUnique({ where: { value: tagValue } })
      const members = tag ? await db.customerTagMember.findMany({ where: { tagId: tag.id } }) : []
      tagClause = { id: { in: members.map(m => m.customerId) } }
    }

    const where: any = {
      role: Role.CUSTOMER,
      ...(status === 'ACTIVE' ? { isActive: true } : status === 'DISABLED' ? { isActive: false } : {}),
      ...searchClause,
      ...tagClause,
    }
    // Active/disabled counts match the current search but ignore the status filter itself,
    // so the "Active"/"Disabled" tiles always reflect the true totals a click would land on
    // instead of just whichever page of rows happens to be loaded.
    const [total, active, disabled, rows, availableTags] = await Promise.all([
      db.user.count({ where }),
      db.user.count({ where: { role: Role.CUSTOMER, isActive: true, ...searchClause, ...tagClause } }),
      db.user.count({ where: { role: Role.CUSTOMER, isActive: false, ...searchClause, ...tagClause } }),
      db.user.findMany({
        where,
        select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true, lastLoginAt: true, _count: { select: { orders: true, reviews: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.customerTag.findMany({ orderBy: { value: 'asc' } }),
    ])

    const ids = rows.map(row => row.id)
    // A plain SQL sum can't net out refunds (sumCustomerSpend needs each order's
    // paymentTransactions to do that -- see lib/orders.ts), so this fetches the orders
    // themselves rather than aggregating in the database.
    const spendOrders = (ids.length
      ? await db.order.findMany({ where: { userId: { in: ids }, status: { not: OrderStatus.CANCELLED } }, select: { userId: true, status: true, grandTotal: true, paymentTransactions: { select: { status: true, amount: true } } } })
      : []) as { userId: string | null; status: OrderStatus; grandTotal: number; paymentTransactions: { status: string; amount: number }[] }[]
    const ordersByCustomer = new Map<string, typeof spendOrders>()
    for (const order of spendOrders) {
      if (!order.userId) continue
      const list = ordersByCustomer.get(order.userId) || []
      list.push(order)
      ordersByCustomer.set(order.userId, list)
    }
    const tagMembers = ids.length
      ? await db.customerTagMember.findMany({ where: { customerId: { in: ids } }, include: { tag: true } })
      : []
    const spendByCustomer = new Map(ids.map(id => [id, sumCustomerSpend(ordersByCustomer.get(id) || [])]))
    const tagsByCustomer = new Map<string, { id: string; value: string }[]>()
    for (const member of tagMembers as any[]) {
      if (!member.tag) continue
      const list = tagsByCustomer.get(member.customerId) || []
      list.push(member.tag)
      tagsByCustomer.set(member.customerId, list)
    }
    const hydratedRows = rows.map(row => ({ ...row, totalSpent: spendByCustomer.get(row.id) || 0, tags: tagsByCustomer.get(row.id) || [] }))

    return json({ rows: hydratedRows, total, active, disabled, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), availableTags })
  } catch (e) {
    // Signed out or not allowed answers 401/403 (it answered 500 for those too, so a screen could not tell
    // a lapsed sign-in from a server failure); anything else is logged and answered 500.
    return routeError(e, 'Unable to load customers', 500)
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('customers.manage')
    const body = await req.json()
    if (body.action === 'bulk') {
      const ids: string[] = Array.from(new Set<string>(Array.isArray(body.ids) ? body.ids.map((x: unknown) => String(x).trim().slice(0, 100)).filter((x: string) => Boolean(x)) : []))
      if (!ids.length) return json({ error: 'Select at least one customer' }, { status: 400 })
      if (ids.length > 500) return json({ error: 'Too many customers selected' }, { status: 400 })
      const bulkAction = String(body.bulkAction || '')
      if (bulkAction === 'ACTIVATE' || bulkAction === 'DISABLE') {
        const result = await db.user.updateMany({ where: { id: { in: ids }, role: Role.CUSTOMER }, data: bulkAction === 'ACTIVATE' ? { isActive: true } : { isActive: false, sessionsRevokedAt: new Date() } })
        await audit(actor.id, 'customer.bulk_updated', 'User', undefined, { ids, action: bulkAction, count: result.count })
        return json({ ok: true, count: result.count })
      }
      if (bulkAction === 'DELETE') {
        const targets = await db.user.findMany({ where: { id: { in: ids }, role: Role.CUSTOMER }, select: { id: true } })
        for (const target of targets) await deleteCustomerCascade(db, target.id)
        await audit(actor.id, 'customer.bulk_deleted', 'User', undefined, { ids: targets.map(t => t.id), count: targets.length })
        return json({ ok: true, count: targets.length })
      }
      return json({ error: 'Unsupported bulk action' }, { status: 400 })
    }

    const name = String(body.name || '').trim()
    const email = String(body.email || '').trim().toLowerCase()
    const phone = body.phone ? String(body.phone).trim() : null
    const password = typeof body.password === 'string' ? body.password : ''
    if (!name || !email) return json({ error: 'Name and email are required' }, { status: 400 })
    const weak = password ? passwordProblem(password, { email }) : null
    if (weak) return json({ error: weak }, { status: 400 })
    const existing = await db.user.findUnique({ where: { email }, select: { id: true } })
    if (existing) return json({ error: 'A customer with this email already exists' }, { status: 409 })
    // No password given: a random one nobody knows (the customer can set their own with "Forgot password").
    const passwordHash = await hashPassword(password || `${crypto.randomUUID()}-${Date.now()}`)
    const customer = await db.user.create({ data: { name, email, phone, passwordHash, role: Role.CUSTOMER, isActive: true, emailVerifiedAt: new Date() } })
    await audit(actor.id, 'customer.created', 'User', customer.id, { email: customer.email })
    runInBackground(dispatchWebhookEvent('customer.created', { id: customer.id, name: customer.name, email: customer.email }).catch(error => console.error('[webhook] customer.created dispatch failed', error)))
    return json({ customer: { id: customer.id, name: customer.name, email: customer.email, phone: customer.phone, isActive: customer.isActive } }, { status: 201 })
  } catch (e) {
    const authReply = authErrorReply(e)
    if (authReply) return authReply
    console.error('[admin/customers] POST failed', e)
    return json({ error: 'Unable to create customer' }, { status: 500 })
  }
}
