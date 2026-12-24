import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStaffRoles, resolvePermissions } from '@/lib/staff-roles'
import { hasPermission } from '@/lib/permissions'

// Approvals (docs/erp-approvals-staff-time-2026-12.md): actions above the owner's thresholds need a second person.
//
// The database is the guard (migration erp_approvals_time): a refund, supplier payment, confirmed purchase order or
// price cut above its rule is refused unless an approved, unused request for that record is named in the same
// transaction. This file is the friendly side: `approvalGate` is called by each route inside its transaction. With an
// approved request it names it (and the database uses it up); without one it files a request for a manager and stops
// with APPROVAL_REQUIRED, so the person sees "Sent for approval" and does the action again once approved.

type Tx = Prisma.TransactionClient
export type ApprovalKind = 'refund' | 'supplier_payment' | 'purchase_order' | 'price_cut'
export const APPROVAL_KINDS: ApprovalKind[] = ['refund', 'supplier_payment', 'purchase_order', 'price_cut']
export const KIND_LABELS: Record<ApprovalKind, { name: string; unit: 'money' | 'percent'; help: string }> = {
  refund: { name: 'Refunds', unit: 'money', help: 'A refund of this much or more (website and admin refunds; the till keeps its manager PIN)' },
  supplier_payment: { name: 'Supplier payments', unit: 'money', help: 'A payment to a supplier of this much or more' },
  purchase_order: { name: 'Purchase orders', unit: 'money', help: 'Confirming a purchase order worth this much or more' },
  price_cut: { name: 'Price cuts', unit: 'percent', help: 'Lowering a product\'s price by this percent or more' },
}
export const APPROVAL_VALID_DAYS = 7

// True when the action is above the rule (the same test the database makes).
export function needsApproval(rule: { enabled: boolean; threshold: number } | null, kind: ApprovalKind, amount: number, oldPrice?: number) {
  if (!rule?.enabled) return false
  if (kind === 'price_cut') return oldPrice !== undefined && oldPrice > 0 && amount < oldPrice && (oldPrice - amount) * 100 >= rule.threshold * oldPrice
  return amount >= rule.threshold
}

export type Gate = { kind: ApprovalKind; entityId: string; amount: number; summary: string; oldPrice?: number }

// Inside the action's own transaction, just before the gated write.
export async function approvalGate(tx: Tx, actor: { id: string }, gate: Gate) {
  const rule = await tx.approvalRule.findUnique({ where: { kind: gate.kind } })
  if (!needsApproval(rule, gate.kind, gate.amount, gate.oldPrice)) return null
  const since = new Date(Date.now() - APPROVAL_VALID_DAYS * 86_400_000)
  const approved = await tx.approvalRequest.findFirst({
    where: { kind: gate.kind, entityId: gate.entityId, status: 'APPROVED', decidedAt: { gt: since }, ...(gate.kind === 'price_cut' ? { amount: gate.amount } : { amount: { gte: gate.amount } }) },
    orderBy: { decidedAt: 'asc' },
  })
  if (approved) {
    await tx.$executeRaw`SELECT set_config('app.approval_id', ${approved.id}, true)`
    return approved.id
  }
  // Filed outside the transaction (which is about to stop), once: the same pending request is reused.
  const pending = await db.approvalRequest.findFirst({ where: { kind: gate.kind, entityId: gate.entityId, amount: gate.amount, status: 'PENDING' } })
  if (!pending) {
    const req = await db.approvalRequest.create({ data: { kind: gate.kind, entityId: gate.entityId, amount: gate.amount, summary: gate.summary.slice(0, 300), requestedById: actor.id } })
    await db.auditLog.create({ data: { actorId: actor.id, action: 'approvals.requested', entity: 'ApprovalRequest', entityId: req.id, metadataJson: JSON.stringify({ kind: gate.kind, amount: gate.amount, summary: req.summary }) } })
    await notifyApprovers(actor.id, req.summary).catch(error => console.error('[approvals] notify failed', error))
  }
  throw userError(`Sent for approval: ${gate.summary}. A manager approves it under Finance > Approvals; then do it again.`, 409, 'APPROVAL_REQUIRED')
}

// Several gated writes in one action (Products > Change prices): every one without an approval is filed at once, then
// the action stops; once all are approved it goes through, naming each approval just before its write (nameApproval).
export async function approvalGateMany(tx: Tx, actor: { id: string }, gates: Gate[]) {
  const ids = new Map<string, string>()
  const missing: Gate[] = []
  const since = new Date(Date.now() - APPROVAL_VALID_DAYS * 86_400_000)
  const rules = new Map((await tx.approvalRule.findMany()).map(r => [r.kind, r]))
  for (const gate of gates) {
    if (!needsApproval(rules.get(gate.kind) ?? null, gate.kind, gate.amount, gate.oldPrice)) continue
    const approved = await tx.approvalRequest.findFirst({ where: { kind: gate.kind, entityId: gate.entityId, status: 'APPROVED', decidedAt: { gt: since }, ...(gate.kind === 'price_cut' ? { amount: gate.amount } : { amount: { gte: gate.amount } }) } })
    if (approved) ids.set(gate.entityId, approved.id)
    else missing.push(gate)
  }
  if (!missing.length) return ids
  for (const gate of missing.slice(0, 200)) {
    if (await db.approvalRequest.findFirst({ where: { kind: gate.kind, entityId: gate.entityId, amount: gate.amount, status: 'PENDING' }, select: { id: true } })) continue
    const req = await db.approvalRequest.create({ data: { kind: gate.kind, entityId: gate.entityId, amount: gate.amount, summary: gate.summary.slice(0, 300), requestedById: actor.id } })
    await db.auditLog.create({ data: { actorId: actor.id, action: 'approvals.requested', entity: 'ApprovalRequest', entityId: req.id, metadataJson: JSON.stringify({ kind: gate.kind, amount: gate.amount, summary: req.summary }) } })
  }
  await notifyApprovers(actor.id, missing.length === 1 ? missing[0].summary : `${missing.length} ${KIND_LABELS[missing[0].kind].name.toLowerCase()} to approve`).catch(error => console.error('[approvals] notify failed', error))
  throw userError(`Sent for approval: ${missing.length === 1 ? missing[0].summary : `${missing.length} changes above the owner's limit`}. A manager approves them under Finance > Approvals; then do it again.`, 409, 'APPROVAL_REQUIRED')
}

export async function nameApproval(tx: Tx, id: string | undefined) {
  if (id) await tx.$executeRaw`SELECT set_config('app.approval_id', ${id}, true)`
}

async function notifyApprovers(requesterId: string, summary: string) {
  const [staff, roles] = await Promise.all([db.user.findMany({ where: { role: { not: 'CUSTOMER' }, isActive: true }, select: { id: true, role: true, staffRoleId: true } }), getStaffRoles()])
  const approvers = staff.filter(u => u.id !== requesterId && hasPermission({ role: u.role, permissions: u.staffRoleId ? resolvePermissions(u, roles) : null }, 'approvals.decide'))
  if (approvers.length) await db.notification.createMany({ data: approvers.slice(0, 50).map(u => ({ userId: u.id, type: 'approval', title: 'Waiting for your approval', body: summary.slice(0, 300) })) })
}

export async function decide(actor: { id: string }, id: string, approve: boolean, rawNote: unknown) {
  const note = String(rawNote ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null
  if (!approve && !note) throw userError('Say why it is turned down.', 400)
  return db.$transaction(async tx => {
    const req = await tx.approvalRequest.findUnique({ where: { id } })
    if (!req) throw userError('Request not found.', 404)
    if (req.requestedById === actor.id) throw userError('Someone else has to decide your own request.', 403)
    const done = await tx.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: actor.id, decidedAt: new Date(), decisionNote: note } })
    if (done.count !== 1) throw userError('This request was already decided.', 409)
    await tx.auditLog.create({ data: { actorId: actor.id, action: approve ? 'approvals.approved' : 'approvals.rejected', entity: 'ApprovalRequest', entityId: id, metadataJson: JSON.stringify({ kind: req.kind, amount: req.amount, note }) } })
    await tx.notification.create({ data: { userId: req.requestedById, type: 'approval', title: approve ? 'Approved: you can go ahead' : 'Not approved', body: `${req.summary}${note ? ` (${note})` : ''}`.slice(0, 300) } })
    return tx.approvalRequest.findUniqueOrThrow({ where: { id } })
  })
}

// The person who asked (or anyone who may decide) withdraws a request that is pending or approved but not used.
export async function cancel(actor: { id: string; canDecide: boolean }, id: string) {
  return db.$transaction(async tx => {
    const req = await tx.approvalRequest.findUnique({ where: { id } })
    if (!req) throw userError('Request not found.', 404)
    if (req.requestedById !== actor.id && !actor.canDecide) throw userError('Only the person who asked, or a manager, can withdraw it.', 403)
    const done = await tx.approvalRequest.updateMany({ where: { id, status: { in: ['PENDING', 'APPROVED'] } }, data: { status: 'CANCELLED' } })
    if (done.count !== 1) throw userError('It can no longer be withdrawn.', 409)
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'approvals.cancelled', entity: 'ApprovalRequest', entityId: id, metadataJson: JSON.stringify({ kind: req.kind }) } })
    return { id }
  })
}

export async function saveRules(actor: { id: string }, input: unknown) {
  const list = Array.isArray(input) ? input : []
  return db.$transaction(async tx => {
    for (const raw of list.slice(0, APPROVAL_KINDS.length) as Record<string, unknown>[]) {
      const kind = String(raw?.kind) as ApprovalKind
      if (!APPROVAL_KINDS.includes(kind)) throw userError('Unknown rule.', 400)
      const threshold = Number(raw.threshold)
      const max = KIND_LABELS[kind].unit === 'percent' ? 100 : 1_000_000_000
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > max) throw userError(`${KIND_LABELS[kind].name}: the limit must be between 0 and ${KIND_LABELS[kind].unit === 'percent' ? '100%' : '10,000,000'}.`, 400)
      if (kind === 'price_cut' && raw.enabled === true && threshold < 1) throw userError('Price cuts: the limit must be at least 1%.', 400)
      await tx.approvalRule.update({ where: { kind }, data: { threshold, enabled: raw.enabled === true } })
    }
    const rules = await tx.approvalRule.findMany()
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'approvals.rules_saved', entity: 'ApprovalRule', entityId: 'all', metadataJson: JSON.stringify(rules.map(r => ({ kind: r.kind, threshold: r.threshold, enabled: r.enabled }))) } })
    return rules
  })
}
