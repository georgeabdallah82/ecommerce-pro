import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { activeShift } from '@/lib/pos-shift'

// Void history (docs/pos-staff-voids-2026-12.md): what was taken out of a sale before it was paid. The POS says what
// left the cart (product, option, how many); the server looks up the name and today's price, so the value a manager
// reads is the shop's own, never one the screen sent. Nothing about stock or money changes: nothing was sold.
export const VOID_KINDS = ['LINE_REMOVED', 'QTY_REDUCED', 'CART_CLEARED', 'HELD_DISCARDED'] as const
export type VoidKind = typeof VOID_KINDS[number]
export const VOID_LABEL: Record<VoidKind, string> = { LINE_REMOVED: 'Item removed', QTY_REDUCED: 'Quantity lowered', CART_CLEARED: 'Sale cleared', HELD_DISCARDED: 'Held sale deleted' }
const MAX_ITEMS = 100

export async function recordVoid(cashierId: string, input: { kind?: unknown; terminalId?: string | null; items?: unknown; clientRef?: unknown }) {
  const kind = String(input.kind ?? '') as VoidKind
  if (!VOID_KINDS.includes(kind)) throw userError('Unknown kind of void.')
  const ref = String(input.clientRef ?? '')
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(ref)) throw userError('Missing reference.')
  const raw = Array.isArray(input.items) ? input.items.slice(0, MAX_ITEMS) : []
  const items = raw.map((i: any) => ({ productId: String(i?.productId ?? '').slice(0, 64), variantId: i?.variantId ? String(i.variantId).slice(0, 64) : null, quantity: Math.floor(Number(i?.quantity)) }))
    .filter(i => i.productId && Number.isFinite(i.quantity) && i.quantity > 0 && i.quantity <= 999)
  if (!items.length) throw userError('Nothing to record.')
  // Sent again (the POS retries when the connection dropped): already recorded.
  if (await db.posVoid.findFirst({ where: { clientRef: { startsWith: `${ref}:` } }, select: { id: true } })) return { recorded: 0, replay: true }
  const [products, shift, currency] = await Promise.all([
    db.product.findMany({ where: { id: { in: [...new Set(items.map(i => i.productId))] } }, select: { id: true, name: true, sku: true, basePrice: true, variants: { select: { id: true, name: true, sku: true, price: true } } } }),
    activeShift(cashierId), getStoreCurrency(),
  ])
  const byId = new Map(products.map(p => [p.id, p]))
  const rows = items.flatMap((i, n) => {
    const p = byId.get(i.productId)
    if (!p) return []
    const v = i.variantId ? p.variants.find(x => x.id === i.variantId) : undefined
    const unitPrice = v?.price ?? p.basePrice
    return [{ cashierId, shiftId: shift?.id ?? null, terminalId: input.terminalId ?? null, kind, productId: p.id, variantId: v?.id ?? null, name: p.name + (v ? ` — ${v.name}` : ''), sku: v?.sku ?? p.sku ?? null, quantity: i.quantity, unitPrice, value: unitPrice * i.quantity, currency, clientRef: `${ref}:${n}` }]
  })
  if (!rows.length) return { recorded: 0, replay: false }
  const made = await db.posVoid.createMany({ data: rows, skipDuplicates: true })
  return { recorded: made.count, replay: false }
}

// Admin › POS › Void history: voids between two dates, newest first, with who did them and totals.
export async function voidsBetween(from: Date, to: Date, opts: { cashierId?: string | null; take?: number } = {}) {
  const where = { createdAt: { gte: from, lt: to }, ...(opts.cashierId ? { cashierId: opts.cashierId } : {}) }
  const [rows, sums, byKind] = await Promise.all([
    db.posVoid.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(opts.take ?? 500, 2000) }),
    db.posVoid.aggregate({ where, _sum: { value: true, quantity: true }, _count: { _all: true } }),
    db.posVoid.groupBy({ by: ['cashierId'], where, _sum: { value: true, quantity: true }, _count: { _all: true } }),
  ])
  const ids = [...new Set([...rows.map(r => r.cashierId), ...byKind.map(b => b.cashierId)])]
  const shiftIds = [...new Set(rows.map(r => r.shiftId).filter(Boolean))] as string[]
  const [users, shifts] = await Promise.all([
    ids.length ? db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [],
    shiftIds.length ? db.posShift.findMany({ where: { id: { in: shiftIds } }, select: { id: true, register: { select: { name: true } } } }) : [],
  ])
  const who = new Map(users.map(u => [u.id, u.name?.trim() || u.email]))
  const reg = new Map(shifts.map(s => [s.id, s.register.name]))
  return {
    rows: rows.map(r => ({ id: r.id, at: r.createdAt.toISOString(), kind: r.kind as VoidKind, cashier: who.get(r.cashierId) ?? 'Removed staff', cashierId: r.cashierId, register: r.shiftId ? reg.get(r.shiftId) ?? null : null, name: r.name, sku: r.sku, quantity: r.quantity, unitPrice: r.unitPrice, value: r.value })),
    totals: { count: sums._count._all, items: sums._sum.quantity ?? 0, value: sums._sum.value ?? 0 },
    byCashier: byKind.map(b => ({ cashierId: b.cashierId, cashier: who.get(b.cashierId) ?? 'Removed staff', count: b._count._all, items: b._sum.quantity ?? 0, value: b._sum.value ?? 0 })).sort((a, b) => b.value - a.value),
  }
}
