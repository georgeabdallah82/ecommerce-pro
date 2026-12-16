import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { MAX_LBP, lbpToCents } from '@/lib/pos-math'
import { currentRate } from '@/lib/pos-fx'
import { getStoreCurrency } from '@/lib/store-currency'
import { lockOpenShift } from '@/lib/pos-shift'
import { lockCustomer } from '@/lib/pos-balances'

// On-account sales (docs/pos-on-account-2026-12.md): a customer the shop lets take goods now and pay later.
// - CustomerAccount holds the credit limit (0 = paying later is off). Only staff with customers.manage set it.
// - CustomerAccountEntry is the ledger: + the customer owes more (a sale on account), - less (a payment, a return
//   put back on the account). The balance is the sum, never a stored number, so it cannot drift from its entries.
// - Every write locks the customer's row first, so two tills charging the same account at once are taken one after
//   the other, each seeing the balance the other left.
export const ACCOUNT_PAYMENT_METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER'] as const
export type AccountPaymentMethod = typeof ACCOUNT_PAYMENT_METHODS[number]
export const MAX_CREDIT_LIMIT = 10_000_000 // $100,000
const MAX_ENTRY = 100_000_000

export async function accountBalance(client: any, userId: string): Promise<number> {
  const r = await client.customerAccountEntry.aggregate({ where: { userId }, _sum: { amount: true } })
  return r._sum.amount ?? 0
}

// What the POS and the admin show for a customer: the limit, what they owe, and what is left to buy on account.
export async function accountSummary(client: any, userId: string) {
  const [acct, balance] = await Promise.all([client.customerAccount.findUnique({ where: { userId } }), accountBalance(client, userId)])
  if (!acct && !balance) return null
  const limit = acct?.creditLimit ?? 0
  return { limit, balance, available: Math.max(0, limit - balance), enabled: limit > 0 }
}

const cents = (v: unknown, what: string) => {
  const n = Math.round(Number(v))
  if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_ENTRY) throw userError(`Enter ${what} above zero.`)
  return n
}
const money = (c: number) => `$${(c / 100).toFixed(2)}`

// ---- A sale on account (called inside the sale's transaction, lib/pos.ts) ----
// Within the limit it goes through; above it, only with a manager's approval (approvedById).
export async function chargeAccount(tx: any, p: { userId: string; amount: number; currency: string; orderId: string; orderNumber: string; shiftId: string; actorId: string; approvedById: string | null }) {
  await lockCustomer(tx, p.userId)
  const acct = await tx.customerAccount.findUnique({ where: { userId: p.userId } })
  if (!acct || acct.creditLimit <= 0) throw userError('Paying later is not switched on for this customer. A manager can switch it on in Admin › Customers.', 409, 'NO_ACCOUNT')
  const balance = await accountBalance(tx, p.userId)
  if (balance + p.amount > acct.creditLimit && !p.approvedById)
    throw userError(`This brings what the customer owes to ${money(balance + p.amount)}, above their limit of ${money(acct.creditLimit)}. A manager needs to approve it.`, 403, 'APPROVAL_REQUIRED')
  return tx.customerAccountEntry.create({ data: { userId: p.userId, type: 'CHARGE', amount: p.amount, currency: p.currency, orderId: p.orderId, shiftId: p.shiftId, actorId: p.actorId, approvedById: balance + p.amount > acct.creditLimit ? p.approvedById : null, note: `Sale #${p.orderNumber}`, clientRef: `charge:${p.orderId}` } })
}

// Whether a sale on account needs a manager, worked out before the sale is written (the sale's transaction checks it
// again on the locked balance).
// Returns why, in the cashier's words, when it does (the reason the manager sees in the PIN box), or null.
export async function needsAccountApproval(userId: string, amount: number): Promise<string | null> {
  const s = await accountSummary(db, userId)
  if (!s?.enabled) throw userError('Paying later is not switched on for this customer. A manager can switch it on in Admin › Customers.', 409, 'NO_ACCOUNT')
  return s.balance + amount > s.limit ? `This brings what the customer owes to ${money(s.balance + amount)}, above their limit of ${money(s.limit)}. A manager needs to approve it.` : null
}

// ---- A return of a sale paid on account: the value goes back on the account (inside the return's transaction) ----
export async function creditAccount(tx: any, p: { userId: string; amount: number; currency: string; returnId: string; orderNumber: string; shiftId: string | null; actorId: string }) {
  await lockCustomer(tx, p.userId)
  return tx.customerAccountEntry.create({ data: { userId: p.userId, type: 'REFUND', amount: -p.amount, currency: p.currency, returnId: p.returnId, shiftId: p.shiftId, actorId: p.actorId, note: `Return on sale #${p.orderNumber}`, clientRef: `refund:${p.returnId}` } })
}

// ---- Money received: at the POS (it goes into that shift's drawer when cash) or recorded in the admin ----
export async function receivePayment(input: { userId: unknown; amount?: unknown; lbp?: unknown; method: unknown; note?: unknown; clientRef: unknown }, ctx: { actorId: string; terminalId?: string; rate?: unknown }) {
  const userId = String(input.userId ?? '').slice(0, 64)
  const method = String(input.method) as AccountPaymentMethod
  if (!ACCOUNT_PAYMENT_METHODS.includes(method)) throw userError('Choose how the customer paid.')
  const clientRef = String(input.clientRef ?? '').slice(0, 80)
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientRef)) throw userError('This payment has no reference. Start again.')
  const existing = await db.customerAccountEntry.findUnique({ where: { clientRef: `pay:${clientRef}` } })
  if (existing) { if (existing.userId !== userId || existing.actorId !== ctx.actorId) throw userError('Unknown payment.'); return { entry: existing, replay: true } }
  const user = await db.user.findFirst({ where: { id: userId, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw userError('That customer account is not available.', 404)
  let amount: number, lbp: number | null = null, rate: number | null = null
  if (method === 'CASH_LBP') {
    if (!ctx.terminalId) throw userError('Pounds are taken at the POS only.')
    const r = await currentRate()
    if (!r) throw userError('No exchange rate is set: pounds cannot be taken.')
    if (Math.round(Number(ctx.rate)) !== r.lbpPerUsd) throw userError(`The exchange rate is now ${r.lbpPerUsd.toLocaleString('en-US')} LBP per dollar. Check the amount and try again.`, 409, 'RATE_CHANGED')
    lbp = Math.round(Number(input.lbp))
    if (!Number.isSafeInteger(lbp) || lbp <= 0 || lbp > MAX_LBP) throw userError('Enter the pounds received.')
    rate = r.lbpPerUsd; amount = lbpToCents(lbp, rate)
  } else amount = cents(input.amount, 'the amount received')
  const note = String(input.note ?? '').trim().slice(0, 300) || null
  const currency = await getStoreCurrency()
  try {
    const entry = await db.$transaction(async (tx: any) => {
      // At the POS: the cashier's own open register, locked, so the cash is counted in this shift's drawer.
      const shift = ctx.terminalId ? await lockOpenShift(tx, ctx.actorId, ctx.terminalId) : null
      if (!shift && (method === 'CASH' || method === 'CASH_LBP') && ctx.terminalId) throw userError('Open a register to take cash.', 409)
      await lockCustomer(tx, user.id)
      const owed = await accountBalance(tx, user.id)
      if (owed <= 0) throw userError('This customer owes nothing.', 409, 'NOTHING_OWED')
      if (amount > owed) throw userError(`The customer owes ${money(owed)}. Take that much or less.`, 409, 'MORE_THAN_OWED')
      return tx.customerAccountEntry.create({ data: { userId: user.id, type: 'PAYMENT', amount: -amount, currency, method, lbp, rate, shiftId: shift?.id ?? null, actorId: ctx.actorId, note: note ?? (shift ? 'Paid at the POS' : 'Recorded in the admin'), clientRef: `pay:${clientRef}` } })
    }, { requireTransaction: true } as any)
    return { entry, replay: false }
  } catch (e: any) {
    if (e?.code === 'P2002') { const again = await db.customerAccountEntry.findUnique({ where: { clientRef: `pay:${clientRef}` } }); if (again) return { entry: again, replay: true } }
    throw e
  }
}

// ---- The admin: the limit, a correction, the statement, everyone who owes ----
export async function setCreditLimit(userId: unknown, limit: unknown, note: unknown, actorId: string) {
  const id = String(userId ?? '').slice(0, 64)
  const n = Math.round(Number(limit))
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_CREDIT_LIMIT) throw userError(`The limit is 0 (off) to ${money(MAX_CREDIT_LIMIT)}.`)
  const user = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw userError('Paying later is for customer accounts only.', 404)
  const text = String(note ?? '').trim().slice(0, 300) || null
  return db.customerAccount.upsert({ where: { userId: id }, create: { userId: id, creditLimit: n, note: text, updatedById: actorId }, update: { creditLimit: n, note: text, updatedById: actorId } })
}

// A correction by a manager: + adds to what the customer owes, - takes off (e.g. a small amount written off). Always
// with a reason; kept in the statement and the audit log.
export async function adjustAccount(userId: unknown, amount: unknown, reason: unknown, actorId: string) {
  const id = String(userId ?? '').slice(0, 64)
  const n = Math.round(Number(amount))
  if (!Number.isSafeInteger(n) || n === 0 || Math.abs(n) > MAX_ENTRY) throw userError('Enter the correction, above or below zero.')
  const why = String(reason ?? '').trim().slice(0, 300)
  if (why.length < 3) throw userError('Say why you are correcting the account.')
  const user = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw userError('That customer account is not available.', 404)
  const currency = await getStoreCurrency()
  return db.$transaction(async (tx: any) => {
    await lockCustomer(tx, id)
    return tx.customerAccountEntry.create({ data: { userId: id, type: 'ADJUSTMENT', amount: n, currency, actorId, note: why } })
  }, { requireTransaction: true } as any)
}

// The statement: every entry with the balance after it, newest first, and the order numbers they belong to.
export async function accountStatement(userId: string, take = 500) {
  const [entries, summary] = await Promise.all([
    db.customerAccountEntry.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    accountSummary(db, userId),
  ])
  const returnIds = [...new Set(entries.map(e => e.returnId).filter(Boolean) as string[])]
  const actorIds = [...new Set(entries.flatMap(e => [e.actorId, e.approvedById]).filter(Boolean) as string[])]
  const rets: { id: string; orderId: string }[] = returnIds.length ? await db.returnRequest.findMany({ where: { id: { in: returnIds } }, select: { id: true, orderId: true } }) : []
  const orderIds = [...new Set([...entries.map(e => e.orderId), ...rets.map(r => r.orderId)].filter(Boolean) as string[])]
  const [orders, actors] = await Promise.all([
    orderIds.length ? db.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true } }) : [],
    actorIds.length ? db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } }) : [],
  ])
  const num = new Map<string, string>(orders.map(o => [o.id, o.orderNumber]))
  const retNum = new Map<string, { id: string; orderNumber: string }>(rets.map(r => [r.id, { id: r.orderId, orderNumber: num.get(r.orderId) ?? '' }]))
  const who = new Map(actors.map(u => [u.id, u.name?.trim() || u.email]))
  let running = 0
  const rows = entries.map(e => {
    running += e.amount
    const ret = e.returnId ? retNum.get(e.returnId) : null
    return { id: e.id, at: e.createdAt.toISOString(), type: e.type, amount: e.amount, balance: running, method: e.method, lbp: e.lbp, orderNumber: (e.orderId && num.get(e.orderId)) || ret?.orderNumber || null, orderId: e.orderId || ret?.id || null, by: e.actorId ? who.get(e.actorId) ?? null : null, approvedBy: e.approvedById ? who.get(e.approvedById) ?? null : null, note: e.note }
  })
  return { summary, aging: agingOf(entries), rows: rows.reverse().slice(0, take), count: rows.length }
}

// How old what is owed is: payments and credits pay off the oldest sales first; what is left of each sale counts from
// its date. Buckets: 0–30, 31–60, 61–90, over 90 days.
export function agingOf(entries: { amount: number; createdAt: Date | string }[], now = new Date()) {
  const open: { amount: number; at: number }[] = []
  let credit = 0
  for (const e of [...entries].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) {
    if (e.amount > 0) {
      let left = e.amount
      if (credit > 0) { const used = Math.min(credit, left); credit -= used; left -= used }
      if (left > 0) open.push({ amount: left, at: new Date(e.createdAt).getTime() })
    } else {
      let pay = -e.amount
      while (pay > 0 && open.length) { const first = open[0]; const used = Math.min(pay, first.amount); first.amount -= used; pay -= used; if (!first.amount) open.shift() }
      credit += pay
    }
  }
  const b = { d30: 0, d60: 0, d90: 0, over90: 0 }
  for (const o of open) {
    const days = Math.floor((now.getTime() - o.at) / 86_400_000)
    if (days <= 30) b.d30 += o.amount; else if (days <= 60) b.d60 += o.amount; else if (days <= 90) b.d90 += o.amount; else b.over90 += o.amount
  }
  return { ...b, oldest: open.length ? new Date(open[0].at).toISOString() : null }
}

// Everyone with an account or a balance: who owes what, the limit, and how old the debt is.
export async function accountsList() {
  const [accounts, sums, entries] = await Promise.all([
    db.customerAccount.findMany(),
    db.customerAccountEntry.groupBy({ by: ['userId'], _sum: { amount: true }, _max: { createdAt: true } }),
    db.customerAccountEntry.findMany({ select: { userId: true, amount: true, createdAt: true, type: true }, orderBy: { createdAt: 'asc' } }),
  ])
  const ids = [...new Set([...accounts.map(a => a.userId), ...sums.map(s => s.userId)])]
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, phone: true } }) : []
  const byUser = new Map<string, typeof entries>()
  for (const e of entries) { const l = byUser.get(e.userId) ?? []; l.push(e); byUser.set(e.userId, l) }
  const rows = ids.map(id => {
    const u = users.find(x => x.id === id), a = accounts.find(x => x.userId === id), s = sums.find(x => x.userId === id)
    const list = byUser.get(id) ?? []
    const lastPayment = [...list].reverse().find(e => e.type === 'PAYMENT')
    const balance = s?._sum.amount ?? 0, limit = a?.creditLimit ?? 0
    return { userId: id, name: u?.name?.trim() || u?.email || 'Unknown', email: u?.email ?? '', phone: u?.phone ?? null, limit, balance, available: Math.max(0, limit - balance), overLimit: limit > 0 ? balance > limit : balance > 0, lastPayment: lastPayment?.createdAt.toISOString() ?? null, lastActivity: s?._max.createdAt?.toISOString() ?? null, aging: agingOf(list) }
  }).sort((x, y) => y.balance - x.balance || x.name.localeCompare(y.name))
  const totals = rows.reduce((t, r) => ({ owed: t.owed + Math.max(0, r.balance), d30: t.d30 + r.aging.d30, d60: t.d60 + r.aging.d60, d90: t.d90 + r.aging.d90, over90: t.over90 + r.aging.over90, customers: t.customers + (r.balance > 0 ? 1 : 0) }), { owed: 0, d30: 0, d60: 0, d90: 0, over90: 0, customers: 0 })
  return { rows, totals }
}
